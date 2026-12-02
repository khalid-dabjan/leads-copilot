import { readFileSync } from "node:fs";
import type { CrmTools } from "@lead-copilot/agent";
import { z } from "zod";
import { syncCrm } from "./crm-sync.js";
import type { Db } from "./db.js";
import type { EventBus } from "./events.js";

/**
 * The seeded demo (D25): conversations recorded once from real runs (pnpm demo:record), replayed with
 * no model calls (pnpm demo:load, POST /api/demo/reset). Rows are stored whole, as Postgres returns
 * them, and inserted back with jsonb_populate_recordset, so the fixture follows the schema exactly.
 */

const Row = z.record(z.string(), z.unknown());
export const DemoState = z.object({
  version: z.literal(1),
  recordedAt: z.string(),
  costUsd: z.number(),
  conversations: z.array(z.object({ id: z.string(), key: z.string(), endMinutesAgo: z.number(), crmSync: z.boolean() })),
  tables: z.object({
    conversations: z.array(Row),
    lead_profiles: z.array(Row),
    messages: z.array(Row),
    drafts: z.array(Row),
    agent_runs: z.array(Row),
  }),
});
export type DemoState = z.infer<typeof DemoState>;

export const readDemoState = (path: string): DemoState => DemoState.parse(JSON.parse(readFileSync(path, "utf8")));

/** Delete the agency's conversations and everything hanging off them (RunLogs included). */
export async function clearConversations(sql: Db, agencyId: string): Promise<number> {
  return sql.begin(async (tx) => {
    await tx`DELETE FROM agent_runs WHERE conversation_id IN (SELECT id FROM conversations WHERE agency_id = ${agencyId})`;
    const gone = await tx`DELETE FROM conversations WHERE agency_id = ${agencyId} RETURNING id`;
    return gone.length;
  });
}

/** The agency's conversations as whole rows, for the fixture. */
export async function exportDemoState(sql: Db, agencyId: string, meta: { id: string; key: string; endMinutesAgo: number }[], costUsd: number): Promise<DemoState> {
  const rows = async (table: string, where: string) =>
    (await sql.unsafe<{ r: Record<string, unknown> }[]>(`SELECT to_jsonb(t) AS r FROM ${table} t WHERE ${where} ORDER BY created_at NULLS LAST`, [agencyId])).map((x) => x.r);
  const inAgency = "conversation_id IN (SELECT id FROM conversations WHERE agency_id = $1)";
  const conversations = await rows("conversations", "agency_id = $1");
  const profiles = (await sql.unsafe<{ r: Record<string, unknown> }[]>(`SELECT to_jsonb(t) AS r FROM lead_profiles t WHERE ${inAgency}`, [agencyId])).map((x) => x.r);
  return DemoState.parse({
    version: 1,
    recordedAt: new Date().toISOString(),
    costUsd,
    conversations: meta.map((m) => ({ ...m, crmSync: conversations.some((c) => c["id"] === m.id && c["crm_synced_at"] !== null) })),
    tables: {
      conversations,
      lead_profiles: profiles,
      messages: await rows("messages", inAgency),
      drafts: await rows("drafts", inAgency),
      agent_runs: await rows("agent_runs", inAgency),
    },
  });
}

/** Move every *_at timestamp of a row by `ms`. */
function shift(row: Record<string, unknown>, ms: number): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const [k, v] of Object.entries(row)) if (k.endsWith("_at") && typeof v === "string") out[k] = new Date(Date.parse(v) + ms).toISOString();
  return out;
}

/**
 * Replace the agency's conversations with the fixture, shifted so each conversation ends
 * `endMinutesAgo` before `now` (the demo always reads as today). Then the CRM sync is replayed for
 * conversations that were synced when recorded (the mock CRM keeps its state in memory).
 */
export async function loadDemoState(d: { sql: Db; bus?: EventBus; crm: CrmTools | null }, agencyId: string, state: DemoState, now = Date.now(), options: { syncCrm?: boolean } = {}) {
  const { sql } = d;
  const t = state.tables;
  const convOf = (r: Record<string, unknown>) => String(r["conversation_id"] ?? r["id"]);
  const delta = new Map<string, number>();
  for (const c of state.conversations) {
    const times = t.messages.filter((m) => m["conversation_id"] === c.id).map((m) => Date.parse(String(m["created_at"])));
    const end = times.length ? Math.max(...times) : now;
    delta.set(c.id, now - c.endMinutesAgo * 60_000 - end);
  }
  const moved = (rows: Record<string, unknown>[]) => rows.map((r) => shift(r, delta.get(convOf(r)) ?? 0));
  // The agency id is taken from the target, so a fixture recorded for one agency id loads into another.
  const conversations = moved(t.conversations).map((c) => ({ ...c, agency_id: agencyId, crm_contact_id: null, crm_synced_at: null, crm_sync_error: null, crm_status: null }));
  const messages = moved(t.messages);

  await clearConversations(sql, agencyId);
  await sql.begin(async (tx) => {
    const insert = (table: string, rows: Record<string, unknown>[]) =>
      rows.length === 0 ? Promise.resolve() : tx.unsafe(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1::text::jsonb)`, [JSON.stringify(rows)]);
    await insert("conversations", conversations);
    await insert("lead_profiles", moved(t.lead_profiles));
    // messages.draft_id and drafts.inbound_message_id point at each other: messages first, links after.
    await insert("messages", messages.map((m) => ({ ...m, draft_id: null })));
    await insert("drafts", moved(t.drafts));
    await insert("agent_runs", moved(t.agent_runs));
    const links = messages.filter((m) => m["draft_id"]).map((m) => ({ id: m["id"], draft_id: m["draft_id"] }));
    if (links.length > 0)
      await tx.unsafe(`UPDATE messages m SET draft_id = l.draft_id FROM jsonb_to_recordset($1::text::jsonb) AS l(id uuid, draft_id uuid) WHERE m.id = l.id`, [JSON.stringify(links)]);
  });

  // deploy:seed loads without a CRM: the API re-syncs decided conversations when it starts (resyncCrm, D30).
  const toSync = options.syncCrm === false ? [] : state.conversations.filter((c) => c.crmSync);
  const results = [];
  for (const c of toSync) results.push(await syncCrm({ sql, bus: d.bus ?? { emit: () => {}, subscribe: () => () => {} }, crm: d.crm }, c.id));
  return { conversations: conversations.length, crmSynced: results.filter((r) => r.ok).length, crmFailed: results.filter((r) => !r.ok).map((r) => (r.ok ? "" : r.error)) };
}
