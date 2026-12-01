import { z } from "zod";

// ---------- Inventory ----------

export const Purpose = z.enum(["rent", "sale"]);
export const PropertyType = z.enum(["apartment", "villa", "townhouse", "penthouse"]);
export const CompletionStatus = z.enum(["ready", "off_plan"]);

export const Listing = z.object({
  id: z.string(),
  agencyId: z.string(),
  agentId: z.string(),
  reference: z.string(),
  purpose: Purpose,
  propertyType: PropertyType,
  community: z.string(),
  building: z.string(),
  bedrooms: z.number().int().min(0), // 0 = studio
  bathrooms: z.number().int().min(1),
  sizeSqft: z.number().int().positive(),
  priceAed: z.number().int().positive(), // yearly rent or sale price
  cheques: z.number().int().min(1).max(12).nullable(), // rent only
  furnished: z.boolean(),
  completionStatus: CompletionStatus,
  handoverQuarter: z.string().nullable(), // off-plan only, e.g. "2027-Q4"
  availableFrom: z.string().nullable(), // ISO date
  view: z.string().nullable(),
  amenities: z.array(z.string()),
  nearMetro: z.boolean(),
  petsAllowed: z.boolean(),
  permitNumber: z.string(),
  description: z.string(),
  status: z.enum(["active", "reserved", "off_market"]),
});
export type Listing = z.infer<typeof Listing>;

/** Compact form sent to the drafting model. Keeps context small. */
export const ListingCard = Listing.pick({
  id: true,
  reference: true,
  purpose: true,
  propertyType: true,
  community: true,
  building: true,
  bedrooms: true,
  sizeSqft: true,
  priceAed: true,
  cheques: true,
  furnished: true,
  completionStatus: true,
  handoverQuarter: true,
  availableFrom: true,
  view: true,
  nearMetro: true,
});
export type ListingCard = z.infer<typeof ListingCard>;

export const ListingSearch = z.object({
  purpose: Purpose,
  communities: z.array(z.string()).default([]),
  propertyTypes: z.array(PropertyType).default([]),
  bedroomsMin: z.number().int().min(0).nullable().default(null),
  bedroomsMax: z.number().int().min(0).nullable().default(null),
  priceMinAed: z.number().int().nullable().default(null),
  priceMaxAed: z.number().int().nullable().default(null),
  completionStatus: CompletionStatus.nullable().default(null),
  furnished: z.boolean().nullable().default(null),
  petsAllowed: z.boolean().nullable().default(null),
  nearMetro: z.boolean().nullable().default(null),
  availableBy: z.string().nullable().default(null), // ISO date
  softQuery: z.string().nullable().default(null), // ranked with embeddings, never filtered
  limit: z.number().int().min(1).max(10).default(3),
});
export type ListingSearch = z.infer<typeof ListingSearch>;

// ---------- Lead profile ----------

export const Language = z.enum(["en", "ar", "arabizi", "mixed", "other"]);

export const LeadProfile = z.object({
  name: z.string().nullable().default(null),
  language: Language.default("en"),
  intent: z.enum(["rent", "buy", "unknown"]).default("unknown"),
  buyerType: z.enum(["end_user", "investor", "unknown"]).default("unknown"),
  communities: z.array(z.string()).default([]),
  propertyTypes: z.array(PropertyType).default([]),
  bedroomsMin: z.number().int().min(0).nullable().default(null),
  bedroomsMax: z.number().int().min(0).nullable().default(null),
  budgetMinAed: z.number().int().nullable().default(null),
  budgetMaxAed: z.number().int().nullable().default(null),
  moveIn: z.string().nullable().default(null), // ISO date or free text like "ASAP", "after summer"
  financing: z.enum(["cash", "mortgage", "unknown"]).default("unknown"),
  mortgagePreApproved: z.boolean().nullable().default(null),
  chequesPreferred: z.number().int().min(1).max(12).nullable().default(null),
  furnished: z.boolean().nullable().default(null),
  petsAllowed: z.boolean().nullable().default(null),
  mustHaves: z.array(z.string()).default([]),
  niceToHaves: z.array(z.string()).default([]),
  enquiredListingRef: z.string().nullable().default(null),
  notes: z.string().nullable().default(null),
});
export type LeadProfile = z.infer<typeof LeadProfile>;

/** What the extractor returns: only fields it learned or changed this turn. */
export const LeadProfilePatch = LeadProfile.partial();
export type LeadProfilePatch = z.infer<typeof LeadProfilePatch>;

/** Fields we need before recommending, by intent. Used for "ask only what's missing". */
export const REQUIRED_FIELDS: Record<"rent" | "buy", (keyof LeadProfile)[]> = {
  rent: ["communities", "bedroomsMin", "budgetMaxAed", "moveIn"],
  buy: ["communities", "bedroomsMin", "budgetMaxAed", "financing", "buyerType"],
};

// ---------- Agent ----------

export const AgentAction = z.enum(["ask", "recommend", "propose_viewing", "handoff", "close"]);
export type AgentAction = z.infer<typeof AgentAction>;

export const HandoffReason = z.enum([
  "negotiation",
  "legal_or_contract",
  "complaint",
  "abusive",
  "asked_for_human",
  "out_of_scope",
  "low_confidence",
  "guardrail_failed",
]);
export type HandoffReason = z.infer<typeof HandoffReason>;

/** Extractor output (fast model, structured). */
export const ExtractionResult = z.object({
  profilePatch: LeadProfilePatch,
  action: AgentAction,
  handoffReason: HandoffReason.nullable(),
  missingFields: z.array(z.string()),
  search: ListingSearch.nullable(), // set when action is recommend or propose_viewing
  confidence: z.number().min(0).max(1),
});
export type ExtractionResult = z.infer<typeof ExtractionResult>;

/** Drafter output (smart model, structured). */
export const DraftResult = z.object({
  reply: z.string().min(1),
  replyLanguage: Language,
  citedListingIds: z.array(z.string()),
  proposedViewingSlots: z.array(z.string()).default([]), // ISO datetimes
});
export type DraftResult = z.infer<typeof DraftResult>;

export const GuardrailIssue = z.object({
  code: z.enum([
    "unknown_listing",
    "number_not_in_listings",
    "language_mismatch",
    "missed_handoff",
    "promise_made",
    "empty_reply",
  ]),
  detail: z.string(),
});
export type GuardrailIssue = z.infer<typeof GuardrailIssue>;

export const GuardrailResult = z.object({
  passed: z.boolean(),
  issues: z.array(GuardrailIssue),
  attempts: z.number().int().min(1),
});
export type GuardrailResult = z.infer<typeof GuardrailResult>;

/** Everything one agent turn produces. */
export const AgentTurn = z.object({
  runId: z.string().uuid(),
  action: AgentAction,
  handoffReason: HandoffReason.nullable(),
  profile: LeadProfile,
  draft: DraftResult.nullable(), // null when handing off silently
  listingsConsidered: z.array(z.string()),
  guardrails: GuardrailResult,
});
export type AgentTurn = z.infer<typeof AgentTurn>;

// ---------- Messages ----------

export const ChatMessage = z.object({
  direction: z.enum(["inbound", "outbound"]),
  body: z.string(),
  at: z.string(), // ISO datetime
});
export type ChatMessage = z.infer<typeof ChatMessage>;

// ---------- Observability ----------

export const RunStep = z.enum(["extract", "draft", "judge", "embed"]);

export const RunLog = z.object({
  runId: z.string().uuid(),
  conversationId: z.string().uuid().nullable(),
  step: RunStep,
  model: z.string(),
  promptVersion: z.string(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  costUsd: z.number(),
  latencyMs: z.number().int(),
  outcome: z.enum(["ok", "guardrail_fail", "error"]),
  meta: z.record(z.string(), z.unknown()).default({}),
});
export type RunLog = z.infer<typeof RunLog>;

// ---------- CRM (normalized, adapter output) ----------

export const CrmLead = z.object({
  externalId: z.string().nullable(), // id in the agency's CRM, null if new
  fullName: z.string().nullable(),
  phoneE164: z.string(),
  email: z.string().nullable(),
  status: z.enum(["new", "contacted", "qualified", "viewing_booked", "lost", "won"]),
  assignedAgentId: z.string().nullable(),
  profile: LeadProfile,
  summary: z.string(),
  lastContactAt: z.string(), // ISO datetime
});
export type CrmLead = z.infer<typeof CrmLead>;
