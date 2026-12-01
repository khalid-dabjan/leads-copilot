import { ConsoleDraft, DiffPart, GuardrailResult, ListingCard, type AgentAction, type HandoffReason, type Language as LanguageSchema } from "@lead-copilot/shared";
import { z } from "zod";

type Language = z.infer<typeof LanguageSchema>;
import type { Q } from "../db.js";

/** What a turn stores next to its draft: everything the console shows about how the draft came about. */
export const TurnRecord = z.object({
  extraction: z.unknown().nullable(),
  search: z.object({ ranking: z.enum(["semantic", "default"]), rankingNote: z.string().nullable() }).nullable(),
  listings: z.array(ListingCard),
  notes: z.array(z.string()),
  profileChanged: z.array(z.string()),
  missingFields: z.array(z.string()),
  regeneratedAfter: z.array(z.string()),
  error: z.string().nullable(),
});
export type TurnRecord = z.infer<typeof TurnRecord>;

export type NewDraft = {
  conversationId: string;
  runId: string;
  action: AgentAction;
  handoffReason: HandoffReason | null;
  body: string | null;
  replyLanguage: Language | null;
  citedListingIds: string[];
  guardrails: GuardrailResult;
  status: "pending" | "closed";
  turn: TurnRecord;
  inboundMessageId: string | null;
  timeToDraftMs: number | null;
  costUsd: number;
};

export async function insertDraft(sql: Q, d: NewDraft): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    INSERT INTO drafts (conversation_id, run_id, action, handoff_reason, body, reply_language, cited_listing_ids, guardrail_result,
                        status, turn, inbound_message_id, time_to_draft_ms, cost_usd)
    VALUES (${d.conversationId}, ${d.runId}, ${d.action}, ${d.handoffReason}, ${d.body}, ${d.replyLanguage}, ${d.citedListingIds}::text[],
            ${sql.json(d.guardrails as never)}, ${d.status}, ${sql.json(d.turn as never)}, ${d.inboundMessageId}, ${d.timeToDraftMs}, ${d.costUsd})
    RETURNING id`;
  if (!row) throw new Error("insertDraft returned no row");
  return row.id;
}

/** A newer turn replaces any pending draft nobody decided on yet. Returns the superseded ids. */
export async function supersedePending(sql: Q, conversationId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`UPDATE drafts SET status = 'superseded' WHERE conversation_id = ${conversationId} AND status = 'pending' RETURNING id`;
  return rows.map((r) => r.id);
}

type DraftRow = {
  id: string;
  runId: string;
  action: AgentAction;
  handoffReason: HandoffReason | null;
  status: ConsoleDraft["status"];
  body: string | null;
  replyLanguage: Language | null;
  citedListingIds: string[];
  guardrailResult: unknown;
  turn: unknown;
  costUsd: number;
  timeToDraftMs: number | null;
  createdAt: Date;
  finalBody: string | null;
  editDiff: unknown;
  editRatio: number | null;
  decidedAt: Date | null;
};

export async function listDrafts(sql: Q, conversationId: string): Promise<{ draft: ConsoleDraft; turn: TurnRecord }[]> {
  const rows = await sql<DraftRow[]>`
    SELECT id, run_id AS "runId", action, handoff_reason AS "handoffReason", status, body, reply_language AS "replyLanguage",
           cited_listing_ids AS "citedListingIds", guardrail_result AS "guardrailResult", turn, cost_usd::float8 AS "costUsd",
           time_to_draft_ms AS "timeToDraftMs", created_at AS "createdAt", final_body AS "finalBody", edit_diff AS "editDiff",
           edit_ratio AS "editRatio", decided_at AS "decidedAt"
    FROM drafts WHERE conversation_id = ${conversationId} ORDER BY created_at, id`;
  return rows.map((r) => {
    const turn = TurnRecord.parse(r.turn);
    const draft = ConsoleDraft.parse({
      id: r.id,
      runId: r.runId,
      action: r.action,
      handoffReason: r.handoffReason,
      status: r.status,
      body: r.body,
      replyLanguage: r.replyLanguage,
      citedListingIds: r.citedListingIds,
      listings: turn.listings,
      notes: turn.notes,
      guardrails: GuardrailResult.parse(r.guardrailResult),
      regeneratedAfter: turn.regeneratedAfter,
      search: turn.search,
      costUsd: r.costUsd,
      timeToDraftMs: r.timeToDraftMs,
      createdAt: r.createdAt.toISOString(),
      finalBody: r.finalBody,
      editDiff: r.editDiff === null ? null : z.array(DiffPart).parse(r.editDiff),
      editRatio: r.editRatio,
      decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
      error: turn.error,
    });
    return { draft, turn };
  });
}
