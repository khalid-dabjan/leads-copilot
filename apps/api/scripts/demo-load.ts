/**
 * pnpm demo:load — replace the agency's conversations with data/demo/demo-state.json, shifted to now,
 * and replay the CRM sync for approved conversations. No model calls. Needs DEMO_MODE=1 and, for the
 * CRM part, the mock CRM (pnpm mock-crm). The console's "Reset demo" does the same (D25).
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openCrm } from "@lead-copilot/agent";
import { loadApiConfig } from "../src/config.js";
import { connectDb } from "../src/db.js";
import { loadDemoState, readDemoState } from "../src/demo.js";
import { DEMO_STATE } from "../src/deps.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

const config = loadApiConfig();
if (!config.demoMode) {
  console.error("demo:load deletes every conversation of the agency in DATABASE_URL. Set DEMO_MODE=1 to allow it.");
  process.exit(1);
}
if (!existsSync(DEMO_STATE)) {
  console.error("data/demo/demo-state.json is missing. Record it once: pnpm demo:record");
  process.exit(1);
}
const crmUp = await fetch(`${config.mockCrmUrl}/health`).then((r) => r.ok).catch(() => false);
if (!crmUp) console.warn(`The mock CRM is not answering at ${config.mockCrmUrl}: conversations load, CRM syncs will show as failed (retry them from the console).`);

const sql = connectDb(config.databaseUrl, { max: 2 });
const communities = (await sql<{ c: string }[]>`SELECT DISTINCT community AS c FROM listings ORDER BY 1`).map((r) => r.c);
const crm = await openCrm({ mcpEntry: root("packages/mcp-crm/src/stdio.ts"), mcpCwd: root("packages/mcp-crm"), crmUrl: config.mockCrmUrl, communities });
try {
  const r = await loadDemoState({ sql, crm: crm.tools }, config.agencyId, readDemoState(DEMO_STATE));
  console.log(`Loaded ${r.conversations} conversations; CRM synced ${r.crmSynced}${r.crmFailed.length ? `, failed ${r.crmFailed.length} (${r.crmFailed[0]})` : ""}.`);
} finally {
  await crm.close();
  await sql.end({ timeout: 2 });
}
