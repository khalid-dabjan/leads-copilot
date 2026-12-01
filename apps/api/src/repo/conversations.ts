import type { Q } from "../db.js";

export type ConversationRow = {
  id: string;
  agencyId: string;
  leadPhone: string;
  leadName: string | null;
  crmContactId: string | null;
  crmSyncedAt: Date | null;
  crmSyncError: string | null;
  crmStatus: string | null;
  lastActivityAt: Date;
  createdAt: Date;
};

const COLUMNS = `id, agency_id AS "agencyId", lead_phone AS "leadPhone", lead_name AS "leadName",
  crm_contact_id AS "crmContactId", crm_synced_at AS "crmSyncedAt", crm_sync_error AS "crmSyncError",
  crm_status AS "crmStatus", last_activity_at AS "lastActivityAt", created_at AS "createdAt"`;

/** One conversation per agency and phone number; the lead's WhatsApp name fills in a missing name. */
export async function upsertConversation(sql: Q, agencyId: string, leadPhone: string, leadName: string | null): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO conversations (agency_id, lead_phone, lead_name)
    VALUES (${agencyId}, ${leadPhone}, ${leadName})
    ON CONFLICT (agency_id, lead_phone) DO UPDATE
      SET lead_name = COALESCE(conversations.lead_name, excluded.lead_name), updated_at = now(), last_activity_at = now()
    RETURNING id`;
  if (!row) throw new Error("upsertConversation returned no row");
  return row.id;
}

export async function getConversation(sql: Q, id: string): Promise<ConversationRow | null> {
  const rows = await sql<ConversationRow[]>`SELECT ${sql.unsafe(COLUMNS)} FROM conversations WHERE id = ${id}`;
  return rows[0] ?? null;
}

export async function listConversations(sql: Q, agencyId: string): Promise<ConversationRow[]> {
  return sql<ConversationRow[]>`SELECT ${sql.unsafe(COLUMNS)} FROM conversations WHERE agency_id = ${agencyId} ORDER BY last_activity_at DESC`;
}

export async function touchConversation(sql: Q, id: string, leadName: string | null): Promise<void> {
  await sql`UPDATE conversations SET last_activity_at = now(), updated_at = now(), lead_name = COALESCE(lead_name, ${leadName}) WHERE id = ${id}`;
}

/**
 * Conversations whose latest inbound message has no draft created after it: a turn that never
 * finished (the API crashed, or was stopped) between storing the message and storing the draft.
 */
export async function conversationsAwaitingTurn(sql: Q, agencyId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT c.id
    FROM conversations c
    JOIN LATERAL (SELECT max(created_at) AS at FROM messages WHERE conversation_id = c.id AND direction = 'inbound') m ON true
    LEFT JOIN LATERAL (SELECT max(created_at) AS at FROM drafts WHERE conversation_id = c.id) d ON true
    WHERE c.agency_id = ${agencyId} AND m.at IS NOT NULL AND (d.at IS NULL OR d.at < m.at)
    ORDER BY m.at`;
  return rows.map((r) => r.id);
}
