import { fileURLToPath } from "node:url";
import { createLoggedClient, createMessagesClient, loadLlmConfig, openCrm, openEmbedder, openInventory, type OpenedInventory } from "@lead-copilot/agent";
import { costToday } from "./summary.js";
import { existsSync } from "node:fs";
import { loadDemoState, readDemoState } from "./demo.js";
import { Agency } from "@lead-copilot/shared";
import type { AppDeps } from "./app.js";
import type { ApiConfig } from "./config.js";
import { connectDb, type Db } from "./db.js";
import { createEventBus } from "./events.js";
import { createTurnRunner } from "./turns/runner.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

export const DEMO_STATE = root("data/demo/demo-state.json");

export class StartupError extends Error {
  override name = "StartupError";
}

/** Load the agency (tone guide) from Postgres; db:load puts it there. */
async function loadAgency(sql: Db, id: string) {
  const rows = await sql<{ id: string; name: string; toneGuide: string }[]>`SELECT id, name, tone_guide AS "toneGuide" FROM agencies WHERE id = ${id}`;
  const a = rows[0];
  if (!a) throw new StartupError(`Agency "${id}" is not in the database. Run: pnpm db:migrate && pnpm db:load`);
  return Agency.pick({ name: true, toneGuide: true }).parse(a);
}

/** Everything the running API needs. MCP servers are spawned once and kept for the process. */
export async function createProductionDeps(config: ApiConfig): Promise<{ deps: AppDeps; close: () => Promise<void> }> {
  const sql = connectDb(config.databaseUrl);
  try {
    await sql`SELECT 1`;
  } catch (err) {
    await sql.end({ timeout: 1 }).catch(() => {});
    throw new StartupError(`Postgres is not reachable at DATABASE_URL (${err instanceof Error ? err.message || (err as { code?: string }).code : String(err)}). Start it: docker compose up -d`);
  }
  const migrations = await sql<{ version: string }[]>`SELECT version FROM schema_migrations`.catch(() => []);
  if (!migrations.some((m) => m.version === "003_m3_console")) throw new StartupError("Database schema is behind. Run: pnpm db:migrate");
  const agency = await loadAgency(sql, config.agencyId);

  const llmConfig = loadLlmConfig();
  const soft = openEmbedder();
  const inventory: OpenedInventory = await openInventory("mcp", {
    listings: [],
    mcpEntry: root("packages/mcp-inventory/src/stdio.ts"),
    mcpCwd: root("packages/mcp-inventory"),
    databaseUrl: config.databaseUrl,
  });
  // mcp-crm is spawned now; the mock CRM behind it may come up later, so a sync fails softly until then.
  const crm = await openCrm({
    mcpEntry: root("packages/mcp-crm/src/stdio.ts"),
    mcpCwd: root("packages/mcp-crm"),
    crmUrl: config.mockCrmUrl,
    communities: await inventory.tools.listCommunities(),
  });
  const bus = createEventBus();
  const runner = createTurnRunner({
    // Past the daily budget, turns are stored as a visible handoff instead of calling the models (D23).
    canRun: async () => ((await costToday(sql)) >= config.dailyBudgetUsd ? { ok: false, reason: "Daily demo budget reached" } : { ok: true }),
    sql,
    bus,
    agencyId: config.agencyId,
    agency,
    turn: { llm: createLoggedClient(createMessagesClient(llmConfig)), config: llmConfig, tools: inventory.tools, ...(soft.embedder ? { embedder: soft.embedder } : {}) },
  });
  console.log(`soft ranking ${soft.status}`);
  return {
    deps: {
      config,
      sql,
      bus,
      runner,
      crm: crm.tools,
      listBuildings: () => inventory.tools.listBuildings(),
      ...(config.demoMode && existsSync(DEMO_STATE)
        ? { resetDemo: () => loadDemoState({ sql, bus, crm: crm.tools }, config.agencyId, readDemoState(DEMO_STATE)) }
        : {}),
    },
    close: async () => {
      await runner.idle();
      await crm.close();
      await inventory.close();
      await sql.end({ timeout: 5 });
    },
  };
}
