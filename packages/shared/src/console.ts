import { z } from "zod";
import { CrmContact, CrmStatus } from "./schemas.js";
import { AgentAction, GuardrailResult, HandoffReason, Language, LeadProfile, ListingCard, RunLog } from "./schemas.js";

/**
 * What the API returns to the console (M3). The console's static mock (step 1) is validated
 * against these same schemas, so the mock and the API cannot drift apart.
 */

/** Where a conversation sits in the agent's attention order. */
export const Attention = z.enum(["needs_review", "handoff", "waiting", "closed"]);
export type Attention = z.infer<typeof Attention>;

export const DraftStatus = z.enum(["pending", "approved", "edited", "rejected", "superseded", "closed"]);
export type DraftStatus = z.infer<typeof DraftStatus>;

/** One piece of a word diff between the draft and what the agent actually sent. */
export const DiffPart = z.object({ op: z.enum(["equal", "insert", "delete"]), text: z.string() });
export type DiffPart = z.infer<typeof DiffPart>;

export const ConsoleMessage = z.object({
  id: z.string(),
  direction: z.enum(["inbound", "outbound"]),
  body: z.string(),
  at: z.string(), // ISO datetime
  draftId: z.string().nullable(), // outbound messages sent from a draft
});
export type ConsoleMessage = z.infer<typeof ConsoleMessage>;

/** A draft as the console shows it: the agent's turn, plus what the human did with it. */
export const ConsoleDraft = z.object({
  id: z.string(),
  runId: z.string(),
  action: AgentAction,
  handoffReason: HandoffReason.nullable(),
  status: DraftStatus,
  body: z.string().nullable(), // null for a handoff or close without a draft
  replyLanguage: Language.nullable(),
  citedListingIds: z.array(z.string()),
  listings: z.array(ListingCard), // considered this turn
  notes: z.array(z.string()), // notes the drafter got, e.g. a reserved listing
  guardrails: GuardrailResult,
  regeneratedAfter: z.array(z.string()), // issue codes that forced a regeneration
  search: z.object({ ranking: z.enum(["semantic", "default"]), rankingNote: z.string().nullable() }).nullable(),
  costUsd: z.number(),
  timeToDraftMs: z.number().int().nullable(),
  createdAt: z.string(),
  finalBody: z.string().nullable(), // what was sent, when edited
  editDiff: z.array(DiffPart).nullable(),
  editRatio: z.number().min(0).max(1).nullable(),
  decidedAt: z.string().nullable(),
  /** Why the agent did not produce a turn normally (e.g. "Daily demo budget reached"); null when it did. */
  error: z.string().nullable().default(null),
});
export type ConsoleDraft = z.infer<typeof ConsoleDraft>;

export const CrmSyncState = z.object({
  state: z.enum(["synced", "failed", "never"]),
  contactId: z.string().nullable(),
  syncedAt: z.string().nullable(),
  error: z.string().nullable(),
  status: CrmStatus.nullable(),
});
export type CrmSyncState = z.infer<typeof CrmSyncState>;

export const ConversationSummary = z.object({
  id: z.string(),
  leadName: z.string().nullable(),
  leadPhone: z.string(), // E.164
  language: Language,
  attention: Attention,
  attentionReason: z.string().nullable(), // e.g. "negotiation" for a handoff
  lastMessage: z.object({ direction: z.enum(["inbound", "outbound"]), body: z.string(), at: z.string() }),
  turnRunning: z.boolean(),
});
export type ConversationSummary = z.infer<typeof ConversationSummary>;

export const ConversationDetail = ConversationSummary.extend({
  messages: z.array(ConsoleMessage),
  profile: LeadProfile,
  /** Profile fields the latest turn changed: the console highlights them. */
  profileChanged: z.array(LeadProfile.keyof()),
  missingFields: z.array(z.string()),
  drafts: z.array(ConsoleDraft), // oldest first
  crm: CrmSyncState,
  /** RunLogs of the latest turn, in call order. */
  latestRuns: z.array(RunLog),
});
export type ConversationDetail = z.infer<typeof ConversationDetail>;

/** The CRM tab: the normalized contact (raw records inside) plus the notes the adapter wrote. */
export const CrmView = z.object({ contact: CrmContact.nullable(), notes: z.array(z.object({ text: z.string(), createdOn: z.string() })) });
export type CrmView = z.infer<typeof CrmView>;

export const RunsSummary = z.object({
  window: z.object({ from: z.string(), to: z.string() }),
  conversations: z.number().int(),
  turns: z.number().int(),
  costTotalUsd: z.number(),
  medianCostPerConversationUsd: z.number(),
  costPerConversation: z.array(z.object({ conversationId: z.string(), leadName: z.string().nullable(), costUsd: z.number() })),
  timeToFirstDraft: z.object({ p50Ms: z.number(), p95Ms: z.number(), samplesMs: z.array(z.number()) }),
  actionMix: z.record(AgentAction, z.number().int()),
  handoffRate: z.number(),
  editRate: z.number(), // edited / (approved + edited + rejected)
  guardrailRegenerationRate: z.number(), // turns with at least one rejected draft attempt
  guardrailFailures: z.object({
    byCode: z.array(z.object({ code: z.string(), count: z.number().int() })),
    recent: z.array(z.object({ conversationId: z.string(), leadName: z.string().nullable(), code: z.string(), detail: z.string(), at: z.string() })),
  }),
  embedFallbacks: z.number().int(),
});
export type RunsSummary = z.infer<typeof RunsSummary>;
