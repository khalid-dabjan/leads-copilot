/**
 * pnpm demo:record — play data/demo/scenarios.json through the API with real models, once, and save
 * the result to data/demo/demo-state.json (D25). Costs about $0.30. Needs Postgres (db:migrate,
 * db:load), the mock CRM (pnpm mock-crm) and DEMO_MODE=1, because it wipes the agency's conversations.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createApp } from "../src/app.js";
import { loadApiConfig } from "../src/config.js";
import { approve, edit, type DecisionDeps } from "../src/decisions.js";
import { clearConversations, exportDemoState } from "../src/demo.js";
import { DEMO_STATE, StartupError, createProductionDeps } from "../src/deps.js";
import { signWebhook } from "../src/routes/webhook.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

const Step = z.union([z.object({ lead: z.string() }), z.object({ decide: z.literal("approve") }), z.object({ decide: z.literal("edit"), append: z.string() })]);
const Scenarios = z.object({
  scenarios: z.array(z.object({ key: z.string(), lead: z.object({ phone: z.string(), name: z.string().nullable() }), endMinutesAgo: z.number(), steps: z.array(Step) })),
});

const config = loadApiConfig();
if (!config.demoMode) {
  console.error("demo:record deletes every conversation of the agency in DATABASE_URL. Set DEMO_MODE=1 to allow it.");
  process.exit(1);
}
const crmUp = await fetch(`${config.mockCrmUrl}/health`).then((r) => r.ok).catch(() => false);
if (!crmUp) {
  console.error(`The mock CRM is not answering at ${config.mockCrmUrl}. Start it: pnpm mock-crm`);
  process.exit(1);
}

const { scenarios } = Scenarios.parse(JSON.parse(readFileSync(root("data/demo/scenarios.json"), "utf8")));
let started: Awaited<ReturnType<typeof createProductionDeps>>;
try {
  started = await createProductionDeps(config);
} catch (err) {
  console.error(err instanceof StartupError ? `Cannot record: ${err.message}` : err);
  process.exit(1);
}
const { deps, close } = started;
const app = createApp(deps);
const decide: DecisionDeps = { sql: deps.sql, bus: deps.bus, crm: deps.crm ?? null, listBuildings: deps.listBuildings ?? (async () => []) };

const removed = await clearConversations(deps.sql, config.agencyId);
console.log(`Cleared ${removed} conversation(s). Recording ${scenarios.length} scenarios with real models.\n`);
const since = new Date();
const meta: { id: string; key: string; endMinutesAgo: number }[] = [];

for (const s of scenarios) {
  let conversationId: string | null = null;
  for (const step of s.steps) {
    if ("lead" in step) {
      const from = s.lead.phone.replace(/^\+/, "");
      const raw = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [{ id: "demo", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "97140000000", phone_number_id: "demo" }, ...(s.lead.name ? { contacts: [{ profile: { name: s.lead.name }, wa_id: from }] } : {}), messages: [{ from, id: `wamid.demo.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: step.lead } }] } }] }],
      });
      const res = await app.request("/webhooks/whatsapp", { method: "POST", body: raw, headers: { "content-type": "application/json", "x-hub-signature-256": signWebhook(config.whatsappAppSecret, raw) } });
      if (!res.ok) throw new Error(`webhook answered ${res.status}`);
      await deps.runner.idle();
      const [row] = await deps.sql<{ id: string }[]>`SELECT id FROM conversations WHERE agency_id = ${config.agencyId} AND lead_phone = ${s.lead.phone}`;
      conversationId = row?.id ?? null;
      const [d] = await deps.sql<{ action: string; status: string; body: string | null }[]>`SELECT action, status, body FROM drafts WHERE conversation_id = ${conversationId} ORDER BY created_at DESC LIMIT 1`;
      console.log(`${s.key.padEnd(9)} lead: ${step.lead.slice(0, 60)}\n${"".padEnd(9)} -> ${d?.action} (${d?.status}): ${(d?.body ?? "(no draft)").replace(/\s+/g, " ").slice(0, 90)}`);
    } else {
      const [pending] = await deps.sql<{ id: string; body: string | null }[]>`SELECT id, body FROM drafts WHERE conversation_id = ${conversationId} AND status = 'pending' ORDER BY created_at DESC LIMIT 1`;
      if (!pending) throw new Error(`${s.key}: no pending draft to ${step.decide}`);
      const r = step.decide === "approve" ? await approve(decide, pending.id) : await edit(decide, pending.id, `${pending.body ?? ""}\n\n${step.append}`.trim());
      console.log(`${"".padEnd(9)} ${step.decide === "edit" ? "edited" : "approved"}, CRM ${r.crm.ok ? `synced (${r.crm.contactId})` : `failed: ${r.crm.error}`}`);
    }
  }
  if (conversationId) meta.push({ id: conversationId, key: s.key, endMinutesAgo: s.endMinutesAgo });
}

const [cost] = await deps.sql<{ usd: number }[]>`SELECT coalesce(sum(cost_usd), 0)::float8 AS usd FROM agent_runs WHERE created_at >= ${since}`;
const state = await exportDemoState(deps.sql, config.agencyId, meta, cost?.usd ?? 0);
writeFileSync(DEMO_STATE, `${JSON.stringify(state, null, 2)}\n`);
console.log(`\nSaved ${state.conversations.length} conversations, ${state.tables.drafts.length} drafts, ${state.tables.agent_runs.length} model calls ($${(cost?.usd ?? 0).toFixed(4)}) to data/demo/demo-state.json`);
await close();
