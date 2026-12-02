import { buildCrmLead, type CrmTools } from "@lead-copilot/agent";
import type { Db } from "./db.js";
import type { EventBus } from "./events.js";
import { getConversation } from "./repo/conversations.js";
import { getProfile } from "./repo/profiles.js";

export type CrmSyncResult = { ok: true; contactId: string; created: boolean; notesAdded: number; droppedFields: string[] } | { ok: false; error: string };

/** How long an approval waits for the CRM before recording a failure (the approval itself never fails). */
export const CRM_SYNC_TIMEOUT_MS = 8000;

/**
 * Write the lead to the agency CRM (SPEC step 8), through mcp-crm (D20): find by phone, create or
 * update, summary note only when it changed. The result is stored on the conversation either way.
 */
export async function syncCrm(d: { sql: Db; bus: EventBus; crm: CrmTools | null }, conversationId: string): Promise<CrmSyncResult> {
  const c = await getConversation(d.sql, conversationId);
  if (!c) return { ok: false, error: "conversation not found" };
  let result: CrmSyncResult;
  if (!d.crm) {
    result = { ok: false, error: "CRM is not configured" };
  } else {
    try {
      const profile = await getProfile(d.sql, conversationId);
      const lead = buildCrmLead({ profile, phoneE164: c.leadPhone, name: profile.name ?? c.leadName, lastContactAt: new Date().toISOString() });
      const r = await withTimeout(d.crm.upsertLead(lead), CRM_SYNC_TIMEOUT_MS);
      result = { ok: true, contactId: r.externalId, created: r.created, notesAdded: r.notesAdded, droppedFields: r.droppedFields };
      await d.sql`UPDATE conversations SET crm_contact_id = ${r.externalId}, crm_synced_at = now(), crm_sync_error = NULL, crm_status = ${r.statusWritten} WHERE id = ${conversationId}`;
    } catch (err) {
      result = { ok: false, error: describe(err) };
    }
  }
  if (!result.ok) await d.sql`UPDATE conversations SET crm_sync_error = ${result.error} WHERE id = ${conversationId}`;
  d.bus.emit({ type: "crm.synced", conversationId });
  return result;
}

/** "fetch failed: connect ECONNREFUSED 127.0.0.1:4010": the useful part of a network error is in its cause. */
function describe(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as { cause?: unknown }).cause;
  return cause instanceof Error && cause.message && cause.message !== err.message ? `${err.message}: ${cause.message}` : err.message;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_, reject) => (t = setTimeout(() => reject(new Error(`CRM did not answer within ${ms / 1000} s`)), ms)))]).finally(() => clearTimeout(t));
}

/**
 * Sync every conversation of the agency with an approved or edited draft (D30). The in-process mock
 * CRM starts empty on every API start, so demo mode calls this at startup to put those leads back.
 * Idempotent: upsert by phone (D20).
 */
export async function resyncCrm(d: { sql: Db; bus: EventBus; crm: CrmTools | null }, agencyId: string): Promise<{ synced: number; failed: number }> {
  const rows = await d.sql<{ id: string }[]>`
    SELECT c.id FROM conversations c
    WHERE c.agency_id = ${agencyId}
      AND EXISTS (SELECT 1 FROM drafts dr WHERE dr.conversation_id = c.id AND dr.status IN ('approved', 'edited'))
    ORDER BY c.created_at`;
  let synced = 0;
  for (const r of rows) if ((await syncCrm(d, r.id)).ok) synced++;
  return { synced, failed: rows.length - synced };
}
