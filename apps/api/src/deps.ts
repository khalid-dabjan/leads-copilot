import { fileURLToPath } from "node:url";
import { createLoggedClient, createMessagesClient, loadLlmConfig, openEmbedder, openInventory, type OpenedInventory } from "@lead-copilot/agent";
import { Agency } from "@lead-copilot/shared";
import type { AppDeps } from "./app.js";
import type { ApiConfig } from "./config.js";
import { connectDb, type Db } from "./db.js";
import { createEventBus } from "./events.js";
import { createTurnRunner } from "./turns/runner.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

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
  const bus = createEventBus();
  const runner = createTurnRunner({
    sql,
    bus,
    agencyId: config.agencyId,
    agency,
    turn: { llm: createLoggedClient(createMessagesClient(llmConfig)), config: llmConfig, tools: inventory.tools, ...(soft.embedder ? { embedder: soft.embedder } : {}) },
  });
  console.log(`soft ranking ${soft.status}`);
  return {
    deps: { config, sql, bus, runner },
    close: async () => {
      await runner.idle();
      await inventory.close();
      await sql.end({ timeout: 5 });
    },
  };
}
