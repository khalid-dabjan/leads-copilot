import {
  ConversationDetail,
  ConversationSummary,
  LeadProfile,
  type Attention,
  type ConsoleDraft,
  type CrmSyncState,
} from "@lead-copilot/shared";
import type { Q } from "./db.js";
import { getConversation, listConversations, type ConversationRow } from "./repo/conversations.js";
import { listDrafts, type TurnRecord } from "./repo/drafts.js";
import { listMessages, type MessageRow } from "./repo/messages.js";
import { getProfile } from "./repo/profiles.js";
import { runsForRun } from "./repo/runs.js";

/**
 * Where a conversation sits in the agent's attention order, from its latest draft (D22):
 * a pending handoff needs a human, any other pending draft needs review, a closed one is closed,
 * and a lead message with no draft yet (a turn still running or one that failed) needs review.
 */
export function attentionOf(latest: ConsoleDraft | null, lastMessage: MessageRow | null): { attention: Attention; reason: string | null } {
  const unanswered = lastMessage?.direction === "inbound" && (!latest || Date.parse(latest.createdAt) < lastMessage.createdAt.getTime());
  if (unanswered) return { attention: "needs_review", reason: null };
  if (!latest) return { attention: "waiting", reason: null };
  if (latest.status === "pending") return latest.action === "handoff" ? { attention: "handoff", reason: latest.error ?? latest.handoffReason } : { attention: "needs_review", reason: null };
  if (latest.status === "closed") return { attention: "closed", reason: "not a lead" };
  return { attention: "waiting", reason: null };
}

function crmState(c: ConversationRow): CrmSyncState {
  if (c.crmSyncError) return { state: "failed", contactId: c.crmContactId, syncedAt: c.crmSyncedAt?.toISOString() ?? null, error: c.crmSyncError, status: null };
  if (c.crmSyncedAt) return { state: "synced", contactId: c.crmContactId, syncedAt: c.crmSyncedAt.toISOString(), error: null, status: (c.crmStatus as CrmSyncState["status"]) ?? null };
  return { state: "never", contactId: null, syncedAt: null, error: null, status: null };
}

type Loaded = { c: ConversationRow; messages: MessageRow[]; drafts: { draft: ConsoleDraft; turn: TurnRecord }[]; profile: LeadProfile };

function summarize({ c, messages, drafts, profile }: Loaded, turnRunning: boolean): ConversationSummary {
  const visible = drafts.filter((d) => d.draft.status !== "superseded");
  const latest = visible.at(-1)?.draft ?? null;
  const last = messages.at(-1) ?? null;
  const { attention, reason } = attentionOf(latest, last);
  return ConversationSummary.parse({
    id: c.id,
    leadName: profile.name ?? c.leadName,
    leadPhone: c.leadPhone,
    language: profile.language,
    attention,
    attentionReason: reason,
    lastMessage: last ? { direction: last.direction, body: last.body, at: last.createdAt.toISOString() } : { direction: "inbound", body: "", at: c.createdAt.toISOString() },
    turnRunning,
  });
}

async function load(sql: Q, c: ConversationRow): Promise<Loaded> {
  const [messages, drafts, profile] = await Promise.all([listMessages(sql, c.id), listDrafts(sql, c.id), getProfile(sql, c.id)]);
  return { c, messages, drafts, profile };
}

export async function conversationList(sql: Q, agencyId: string, isRunning: (id: string) => boolean): Promise<ConversationSummary[]> {
  const rows = await listConversations(sql, agencyId);
  const loaded = await Promise.all(rows.map((c) => load(sql, c)));
  return loaded.map((l) => summarize(l, isRunning(l.c.id)));
}

export async function conversationDetail(sql: Q, id: string, isRunning: (id: string) => boolean): Promise<ConversationDetail | null> {
  const c = await getConversation(sql, id);
  if (!c) return null;
  const l = await load(sql, c);
  const latestTurn = l.drafts.filter((d) => d.draft.status !== "superseded").at(-1) ?? l.drafts.at(-1);
  return ConversationDetail.parse({
    ...summarize(l, isRunning(c.id)),
    messages: l.messages.map((m) => ({ id: m.id, direction: m.direction, body: m.body, at: m.createdAt.toISOString(), draftId: m.draftId })),
    profile: l.profile,
    profileChanged: (latestTurn?.turn.profileChanged ?? []).filter((k) => k in LeadProfile.shape),
    missingFields: latestTurn?.turn.missingFields ?? [],
    drafts: l.drafts.map((d) => d.draft),
    crm: crmState(c),
    latestRuns: latestTurn ? await runsForRun(sql, latestTurn.draft.runId) : [],
  });
}
