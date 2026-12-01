import type { ChatMessage } from "@lead-copilot/shared";
import type { Q } from "../db.js";

export type MessageRow = { id: string; direction: "inbound" | "outbound"; body: string; createdAt: Date; draftId: string | null; waMessageId: string | null };

/**
 * Store an inbound message once. A WhatsApp retry (same wa message id) inserts nothing and returns
 * null: that is the webhook's idempotency.
 */
export async function insertInbound(sql: Q, conversationId: string, waMessageId: string, body: string, at: string): Promise<string | null> {
  const rows = await sql<{ id: string }[]>`
    INSERT INTO messages (conversation_id, direction, body, wa_message_id, created_at)
    VALUES (${conversationId}, 'inbound', ${body}, ${waMessageId}, ${at}::timestamptz)
    ON CONFLICT (wa_message_id) DO NOTHING
    RETURNING id`;
  return rows[0]?.id ?? null;
}

export async function insertOutbound(sql: Q, conversationId: string, body: string, draftId: string | null): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO messages (conversation_id, direction, body, draft_id) VALUES (${conversationId}, 'outbound', ${body}, ${draftId}) RETURNING id`;
  if (!row) throw new Error("insertOutbound returned no row");
  return row.id;
}

export async function listMessages(sql: Q, conversationId: string): Promise<MessageRow[]> {
  return sql<MessageRow[]>`
    SELECT id, direction, body, created_at AS "createdAt", draft_id AS "draftId", wa_message_id AS "waMessageId"
    FROM messages WHERE conversation_id = ${conversationId} ORDER BY created_at, id`;
}

export const toChatMessages = (rows: MessageRow[]): ChatMessage[] => rows.map((m) => ({ direction: m.direction, body: m.body, at: m.createdAt.toISOString() }));
