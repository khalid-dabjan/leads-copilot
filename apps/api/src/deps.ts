import { existsSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import {
  connectInMemoryServer,
  createLoggedClient,
  createMcpCrm,
  createMcpInventory,
  createMessagesClient,
  loadLlmConfig,
  openCrm,
  openEmbedder,
  openInventory,
  type CrmTools,
  type InventoryTools,
} from "@lead-copilot/agent";
import { createCrmServer, createMockCrmAdapter } from "@lead-copilot/mcp-crm";
import { createInventoryServer, createPgInventory, migrate } from "@lead-copilot/mcp-inventory";
import { createMockCrm } from "@lead-copilot/mock-crm";
import { Agency } from "@lead-copilot/shared";
import type { AppDeps, HealthCheck, HealthReport } from "./app.js";
import type { ApiConfig } from "./config.js";
import { resyncCrm } from "./crm-sync.js";
import { connectDb, type Db } from "./db.js";
import { loadDemoState, readDemoState } from "./demo.js";
import { createEventBus } from "./events.js";
import { repoPath } from "./paths.js";
import { costToday } from "./summary.js";
import { createTurnRunner } from "./turns/runner.js";

export const DEMO_STATE = repoPath("data/demo/demo-state.json");

const SEED_HINT = "Load the seed once: pnpm deploy:seed on the server (locally: pnpm db:load).";

export class StartupError extends Error {
  override name = "StartupError";
}

const describeErr = (err: unknown) => (err instanceof Error ? err.message || ((err as { code?: string }).code ?? err.name) : String(err));

/** Load the agency (tone guide) from Postgres; the seed puts it there. */
async function loadAgency(sql: Db, id: string) {
  const rows = await sql<{ id: string; name: string; toneGuide: string }[]>`SELECT id, name, tone_guide AS "toneGuide" FROM agencies WHERE id = ${id}`;
  const a = rows[0];
  if (!a) throw new StartupError(`Agency "${id}" is not in the database. ${SEED_HINT}`);
  return Agency.pick({ name: true, toneGuide: true }).parse(a);
}

/** Resolve within `ms`, or reject with a readable timeout. For health checks. */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => (t = setTimeout(() => reject(new Error(`${what} did not answer within ${ms / 1000} s`)), ms)))]).finally(() => clearTimeout(t));
}

async function check(required: boolean, fn: () => Promise<string>): Promise<HealthCheck> {
  try {
    return { ok: true, required, detail: await fn() };
  } catch (err) {
    return { ok: false, required, detail: describeErr(err) };
  }
}

/**
 * The mock CRM for single-process demo mode (D30): reuse one that already answers on MOCK_CRM_URL (pnpm dev
 * runs its own), otherwise serve it from this process on that host and port. State is in memory.
 */
async function startMockCrm(url: string): Promise<{ server: ServerType | null; where: string }> {
  const up = await fetch(new URL("/health", url), { signal: AbortSignal.timeout(1000) }).then((r) => r.ok).catch(() => false);
  if (up) return { server: null, where: `reusing the mock CRM already running at ${url}` };
  const u = new URL(url);
  const seed = JSON.parse(readFileSync(repoPath("data/mock-crm-contacts.json"), "utf8")) as unknown[];
  const { app } = createMockCrm(seed);
  const server = await new Promise<ServerType>((resolve, reject) => {
    const s = serve({ fetch: app.fetch, port: Number(u.port || 4010), hostname: u.hostname }, () => resolve(s));
    s.once("error", reject);
  });
  const addr = server.address() as AddressInfo;
  return { server, where: `mock CRM in this process on http://${addr.address}:${addr.port}` };
}

export type ProductionDeps = {
  deps: AppDeps;
  /** Run after the server listens: demo mode refills the in-memory mock CRM. */
  afterStart: () => Promise<void>;
  close: () => Promise<void>;
};

/**
 * Everything the running API needs. On start: Postgres reachable, pending migrations applied (D30), seed
 * present. DEMO_MODE=1 runs mcp-inventory, mcp-crm and the mock CRM in this process (one daemon, D30);
 * otherwise the MCP servers are spawned over stdio with tsx, as in development.
 */
export async function createProductionDeps(config: ApiConfig): Promise<ProductionDeps> {
  const sql = connectDb(config.databaseUrl);
  try {
    await sql`SELECT 1`;
  } catch (err) {
    await sql.end({ timeout: 1 }).catch(() => {});
    throw new StartupError(
      `Postgres is not reachable at DATABASE_URL (${describeErr(err)}). Check that the database container is running (docker ps) and that DATABASE_URL points at it (locally: docker compose up -d).`,
    );
  }
  try {
    const applied = await migrate(sql, repoPath("db"));
    if (applied.length > 0) console.log(`Migrations applied: ${applied.join(", ")}`);
  } catch (err) {
    await sql.end({ timeout: 1 }).catch(() => {});
    throw new StartupError(`Migrations failed: ${describeErr(err)}. The pgvector image (pgvector/pgvector:pg16) is required for CREATE EXTENSION vector.`);
  }
  const listingCount = Number((await sql<{ n: string }[]>`SELECT count(*) AS n FROM listings`)[0]?.n ?? 0);
  if (listingCount === 0) {
    await sql.end({ timeout: 1 });
    throw new StartupError(`The listings table is empty. ${SEED_HINT}`);
  }
  const agency = await loadAgency(sql, config.agencyId).catch(async (err: unknown) => {
    await sql.end({ timeout: 1 });
    throw err;
  });
  const communities = (await sql<{ c: string }[]>`SELECT DISTINCT community AS c FROM listings ORDER BY 1`).map((r) => r.c);

  const llmConfig = loadLlmConfig();
  const soft = openEmbedder();
  let inventoryTools: InventoryTools;
  let crmTools: CrmTools;
  const closers: (() => Promise<void>)[] = [];

  if (config.demoMode) {
    const mock = await startMockCrm(config.mockCrmUrl);
    console.log(mock.where);
    if (mock.server) closers.push(() => new Promise<void>((res) => mock.server!.close(() => res())));
    const inv = await connectInMemoryServer("inventory", createInventoryServer(createPgInventory(sql)));
    const crm = await connectInMemoryServer("crm", createCrmServer(createMockCrmAdapter({ baseUrl: config.mockCrmUrl, communities })));
    closers.push(crm.close, inv.close);
    inventoryTools = createMcpInventory(inv.client);
    crmTools = createMcpCrm(crm.client);
  } else {
    const inventory = await openInventory("mcp", {
      listings: [],
      mcpEntry: repoPath("packages/mcp-inventory/src/stdio.ts"),
      mcpCwd: repoPath("packages/mcp-inventory"),
      databaseUrl: config.databaseUrl,
    });
    // mcp-crm is spawned now; the mock CRM behind it may come up later, so a sync fails softly until then.
    const crm = await openCrm({ mcpEntry: repoPath("packages/mcp-crm/src/stdio.ts"), mcpCwd: repoPath("packages/mcp-crm"), crmUrl: config.mockCrmUrl, communities });
    closers.push(crm.close, inventory.close);
    inventoryTools = inventory.tools;
    crmTools = crm.tools;
  }

  const bus = createEventBus();
  const runner = createTurnRunner({
    // Past the daily budget, turns are stored as a visible handoff instead of calling the models (D23).
    canRun: async () => ((await costToday(sql)) >= config.dailyBudgetUsd ? { ok: false, reason: "Daily demo budget reached" } : { ok: true }),
    sql,
    bus,
    agencyId: config.agencyId,
    agency,
    turn: { llm: createLoggedClient(createMessagesClient(llmConfig)), config: llmConfig, tools: inventoryTools, ...(soft.embedder ? { embedder: soft.embedder } : {}) },
  });
  console.log(`soft ranking ${soft.status}`);

  /** GET /healthz: each dependency, with a timeout, no secrets. The embedder is optional (keyword ranking without it). */
  const health = async (): Promise<HealthReport> => {
    const [db, inventory, crm] = await Promise.all([
      check(true, async () => {
        await within(sql`SELECT 1`, 2000, "Postgres");
        return "reachable";
      }),
      check(true, async () => `${(await within(inventoryTools.listCommunities(), 3000, "mcp-inventory")).length} communities`),
      check(true, async () => {
        await within(crmTools.findContact("+971500000000"), 3000, "mcp-crm");
        return config.demoMode ? "mock CRM in this process" : "mock CRM over mcp-crm";
      }),
    ]);
    return { db, inventory, crm, embedder: { ok: soft.embedder !== null, required: false, detail: soft.status } };
  };

  return {
    deps: {
      config,
      sql,
      bus,
      runner,
      crm: crmTools,
      health,
      listBuildings: () => inventoryTools.listBuildings(),
      ...(config.demoMode && existsSync(DEMO_STATE)
        ? { resetDemo: () => loadDemoState({ sql, bus, crm: crmTools }, config.agencyId, readDemoState(DEMO_STATE)) }
        : {}),
    },
    afterStart: async () => {
      if (!config.demoMode) return;
      const r = await resyncCrm({ sql, bus, crm: crmTools }, config.agencyId);
      if (r.synced + r.failed > 0) console.log(`CRM: re-synced ${r.synced} approved conversation(s)${r.failed ? `, ${r.failed} failed` : ""}`);
    },
    close: async () => {
      await runner.idle();
      for (const c of closers) await c().catch(() => {});
      await sql.end({ timeout: 5 });
    },
  };
}
