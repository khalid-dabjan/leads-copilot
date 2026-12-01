import { validateDraft, type CrmTools } from "@lead-copilot/agent";
import { isolateLatinRuns, type DiffPart, type GuardrailIssue } from "@lead-copilot/shared";
import { diffWords } from "diff";
import type { Db } from "./db.js";
import type { EventBus } from "./events.js";
import { syncCrm, type CrmSyncResult } from "./crm-sync.js";
import { touchConversation } from "./repo/conversations.js";
import { listDrafts } from "./repo/drafts.js";
import { insertOutbound, listMessages } from "./repo/messages.js";
import { getProfile } from "./repo/profiles.js";

export type DecisionDeps = { sql: Db; bus: EventBus; crm: CrmTools | null; listBuildings: () => Promise<string[]> };

export class DecisionError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 409 | 422,
  ) {
    super(message);
  }
}

type PendingDraft = { id: string; conversationId: string; body: string | null; status: string; action: string; replyLanguage: string | null; citedListingIds: string[] };

async function loadPending(sql: Db, draftId: string): Promise<PendingDraft> {
  const rows = await sql<PendingDraft[]>`
    SELECT id, conversation_id AS "conversationId", body, status, action, reply_language AS "replyLanguage", cited_listing_ids AS "citedListingIds"
    FROM drafts WHERE id = ${draftId}`;
  const d = rows[0];
  if (!d) throw new DecisionError("draft not found", 404);
  if (d.status !== "pending") throw new DecisionError(`draft is already ${d.status}`, 409);
  return d;
}

/**
 * Word diff between the draft and what was sent, plus the share of characters changed. diffWords keeps
 * a multi-word change as one run ("more details" -> "past rents"); diffWordsWithSpace would split it
 * around the shared space.
 */
export function editDiff(before: string, after: string): { parts: DiffPart[]; ratio: number } {
  const parts: DiffPart[] = diffWords(before, after).map((c) => ({ op: c.added ? "insert" : c.removed ? "delete" : "equal", text: c.value }));
  const changed = parts.filter((p) => p.op !== "equal").reduce((n, p) => n + p.text.length, 0);
  const total = parts.reduce((n, p) => n + p.text.length, 0);
  return { parts, ratio: total === 0 ? 0 : Math.min(1, changed / total) };
}

/**
 * Store the decision and the outbound message in one transaction (the decide-once guard is the
 * status check in the UPDATE), then sync the CRM. A CRM failure never undoes the decision.
 * Arabic replies get Latin runs isolated as they are sent, after the guardrails saw the clean text (D24).
 */
async function send(d: DecisionDeps, draft: PendingDraft, status: "approved" | "edited", body: string, extra: { finalBody: string | null; diff: DiffPart[] | null; ratio: number | null }) {
  const sent = isolateLatinRuns(body);
  const messageId = await d.sql.begin(async (tx) => {
    const updated = await tx`
      UPDATE drafts SET status = ${status}, decided_at = now(), decided_by = 'console', final_body = ${extra.finalBody},
             edit_diff = ${extra.diff === null ? null : tx.json(extra.diff as never)}, edit_ratio = ${extra.ratio}
      WHERE id = ${draft.id} AND status = 'pending' RETURNING id`;
    if (updated.length === 0) throw new DecisionError("draft was decided by someone else", 409);
    const id = await insertOutbound(tx, draft.conversationId, sent, draft.id);
    await touchConversation(tx, draft.conversationId, null);
    return id;
  });
  d.bus.emit({ type: "draft.updated", conversationId: draft.conversationId, draftId: draft.id });
  d.bus.emit({ type: "message.created", conversationId: draft.conversationId, messageId });
  d.bus.emit({ type: "conversation.updated", conversationId: draft.conversationId });
  const crm = await syncCrm(d, draft.conversationId);
  return { draftId: draft.id, messageId, crm };
}

export async function approve(d: DecisionDeps, draftId: string): Promise<{ draftId: string; messageId: string; crm: CrmSyncResult }> {
  const draft = await loadPending(d.sql, draftId);
  if (draft.body === null) throw new DecisionError("this handoff has no draft to approve: write a reply instead", 422);
  return send(d, draft, "approved", draft.body, { finalBody: null, diff: null, ratio: null });
}

/**
 * Send an edited draft, or a reply written from scratch for a handoff without a draft.
 * The guardrails run on the edited text and come back as warnings: a human may send it anyway.
 */
export async function edit(d: DecisionDeps, draftId: string, body: string): Promise<{ draftId: string; messageId: string; crm: CrmSyncResult; warnings: GuardrailIssue[] }> {
  const text = body.trim();
  if (text === "") throw new DecisionError("the reply is empty", 422);
  const draft = await loadPending(d.sql, draftId);
  const warnings = await editWarnings(d, draft, text);
  const { parts, ratio } = editDiff(draft.body ?? "", text);
  const r = await send(d, draft, "edited", text, { finalBody: text, diff: parts, ratio });
  return { ...r, warnings };
}

/** The guardrail warnings for text being edited, without sending it (the console checks as the agent types). */
export async function check(d: DecisionDeps, draftId: string, body: string): Promise<{ warnings: GuardrailIssue[] }> {
  const draft = await loadPending(d.sql, draftId);
  const text = body.trim();
  return { warnings: text === "" ? [] : await editWarnings(d, draft, text) };
}

export async function reject(d: DecisionDeps, draftId: string, reason: string | null): Promise<{ draftId: string }> {
  const draft = await loadPending(d.sql, draftId);
  const updated = await d.sql`UPDATE drafts SET status = 'rejected', decided_at = now(), decided_by = 'console', reject_reason = ${reason} WHERE id = ${draft.id} AND status = 'pending' RETURNING id`;
  if (updated.length === 0) throw new DecisionError("draft was decided by someone else", 409);
  d.bus.emit({ type: "draft.updated", conversationId: draft.conversationId, draftId });
  d.bus.emit({ type: "conversation.updated", conversationId: draft.conversationId });
  return { draftId };
}

/** The same deterministic checks the agent's drafts pass (D6), on the text a human wrote. */
async function editWarnings(d: DecisionDeps, draft: PendingDraft, text: string): Promise<GuardrailIssue[]> {
  const [profile, messages, drafts, knownBuildings] = await Promise.all([getProfile(d.sql, draft.conversationId), listMessages(d.sql, draft.conversationId), listDrafts(d.sql, draft.conversationId), d.listBuildings()]);
  const turn = drafts.find((x) => x.draft.id === draft.id)?.turn;
  const language = (draft.replyLanguage ?? profile.language) as Parameters<typeof validateDraft>[0]["draft"]["replyLanguage"];
  return validateDraft({
    // A human may mention any listing the agent considered this turn, not only the ones it cited.
    draft: { reply: text, replyLanguage: language, citedListingIds: (turn?.listings ?? []).map((l) => l.id), proposedViewingSlots: [] },
    // A human may write anything on a handoff: skip the handoff-trigger check by validating as the action it is.
    action: draft.action as Parameters<typeof validateDraft>[0]["action"],
    profile,
    listingsThisTurn: turn?.listings ?? [],
    knownBuildings,
    leadMessages: messages.filter((m) => m.direction === "inbound").map((m) => m.body),
  }).filter((i) => i.code !== "missed_handoff");
}
