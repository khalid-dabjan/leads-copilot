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
  petsAllowed: true,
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
  /** The lead refused the other kind ("no off-plan"): no ready/off-plan fallback (D18). */
  completionStrict: z.boolean().default(false),
  furnished: z.boolean().nullable().default(null),
  petsAllowed: z.boolean().nullable().default(null),
  nearMetro: z.boolean().nullable().default(null),
  availableBy: z.string().nullable().default(null), // ISO date, hard filter: available on or before this date
  moveInDate: z.string().nullable().default(null), // ISO date, ranking only: prefer availability closest to it
  softQuery: z.string().nullable().default(null), // ranked with embeddings, never filtered
  limit: z.number().int().min(1).max(10).default(3),
});
export type ListingSearch = z.infer<typeof ListingSearch>;

// ---------- Agency ----------

export const AgencyAgent = z.object({
  id: z.string(),
  name: z.string(),
  languages: z.array(z.string()),
  communities: z.array(z.string()),
});
export type AgencyAgent = z.infer<typeof AgencyAgent>;

export const Agency = z.object({
  id: z.string(),
  name: z.string(),
  toneGuide: z.string(),
  agents: z.array(AgencyAgent),
});
export type Agency = z.infer<typeof Agency>;

/** A soft query embedded by the agent. The inventory only soft-ranks when its listings were embedded with the same model. */
export const QueryEmbedding = z.object({ model: z.string(), vector: z.array(z.number()) });
export type QueryEmbedding = z.infer<typeof QueryEmbedding>;

/** Input of the search_listings tool. */
export const SearchListingsInput = z.object({ search: ListingSearch, queryEmbedding: QueryEmbedding.nullable() });
export type SearchListingsInput = z.infer<typeof SearchListingsInput>;

/** Output of the search_listings tool. `ranking` says whether a soft query was used to order the results. */
export const InventorySearchResult = z.object({
  listings: z.array(ListingCard),
  ranking: z.enum(["semantic", "default"]),
  rankingNote: z.string().nullable(),
});
export type InventorySearchResult = z.infer<typeof InventorySearchResult>;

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
  /** The lead said "around" / "about" / حوالي: the search allows 10% over, and the console says "About". */
  budgetIsApproximate: z.boolean().default(false),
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

/**
 * What the extractor returns: only fields it learned or changed this turn.
 * Built without the defaults: in zod 4, `LeadProfile.partial()` still fills every
 * missing field with its default, so merging such a patch would erase known fields.
 */
const patchShape = Object.fromEntries(
  Object.entries(LeadProfile.shape).map(([key, field]) => [key, field.removeDefault().optional()]),
) as { [K in keyof typeof LeadProfile.shape]: z.ZodOptional<ReturnType<(typeof LeadProfile.shape)[K]["removeDefault"]>> };
export const LeadProfilePatch = z.object(patchShape);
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

/**
 * What the fast model actually returns. Flat, every field required, no nulls: the API rejects the
 * nested, mostly optional ExtractionResult shape as too complex to compile (D17). Sentinels mean
 * "not learned this turn": -1 for numbers, "" for strings, [] for lists, "unknown" for enums.
 * The agent converts it to an ExtractionResult and builds the listing search from the merged profile.
 */
export const TriState = z.enum(["yes", "no", "unknown"]);
export const ExtractorOutput = z.object({
  // Profile fields learned or changed this turn.
  name: z.string(),
  language: Language,
  intent: LeadProfile.shape.intent.removeDefault(),
  buyerType: LeadProfile.shape.buyerType.removeDefault(),
  communities: z.array(z.string()),
  propertyTypes: z.array(PropertyType),
  bedroomsMin: z.number().int(),
  bedroomsMax: z.number().int(),
  budgetMinAed: z.number().int(),
  budgetMaxAed: z.number().int(),
  moveIn: z.string(),
  financing: LeadProfile.shape.financing.removeDefault(),
  mortgagePreApproved: TriState,
  chequesPreferred: z.number().int(),
  furnished: TriState,
  petsAllowed: TriState,
  mustHaves: z.array(z.string()),
  niceToHaves: z.array(z.string()),
  enquiredListingRef: z.string(),
  notes: z.string(),
  // Decision.
  action: AgentAction,
  handoffReason: z.enum([...HandoffReason.options, "none"]),
  // Search hints from the conversation that the profile does not hold.
  budgetIsApproximate: z.boolean(),
  // "ready_only": the lead refused off-plan, a hard constraint (no D18 fallback); "ready" is a preference.
  completionStatus: z.enum([...CompletionStatus.options, "any", "ready_only"]),
  nearMetro: z.boolean(),
  softQuery: z.string(),
  confidence: z.number().min(0).max(1),
});
export type ExtractorOutput = z.infer<typeof ExtractorOutput>;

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

// ---------- Evals ----------

/** Constraints on the listings a reply cites (evals/README.md). Field constraints apply to every cited listing. */
export const EvalCitedListings = z
  .object({
    min: z.number().int().min(0),
    max: z.number().int().min(0),
    mustInclude: z.array(z.string()),
    mustExclude: z.array(z.string()),
    purpose: Purpose,
    communities: z.array(z.string()),
    bedroomsMin: z.number().int().min(0),
    bedroomsMax: z.number().int().min(0),
    priceMaxAed: z.number().int(),
    completionStatus: CompletionStatus,
    petsAllowed: z.boolean(),
    nearMetro: z.boolean(),
    availableBy: z.string(),
  })
  .partial()
  .strict();
export type EvalCitedListings = z.infer<typeof EvalCitedListings>;

/** A case's expectations. Strict, so a typo in a case file fails loudly instead of being skipped. */
export const EvalExpect = z
  .object({
    action: z.array(AgentAction).min(1),
    handoffReason: HandoffReason.optional(),
    profile: LeadProfilePatch.optional(),
    replyLanguage: z.union([Language, z.array(Language)]).optional(),
    mustAskFor: z.array(LeadProfile.keyof()).optional(),
    citedListings: EvalCitedListings.optional(),
    judgeCriteria: z.array(z.string()).optional(),
  })
  .strict();
export type EvalExpect = z.infer<typeof EvalExpect>;

/** One case in evals/cases/*.json (see evals/README.md). */
export const EvalCase = z
  .object({
    id: z.string(),
    category: z.string(),
    description: z.string(),
    lead: z.object({ phone: z.string(), name: z.string().nullable() }),
    conversation: z.array(z.object({ direction: z.enum(["inbound", "outbound"]), body: z.string() })),
    /** The concrete wrong behaviours this case catches. Required: a case that cannot fail proves nothing. */
    failsIf: z.array(z.string()).min(1),
    expect: EvalExpect,
  })
  .strict();
export type EvalCase = z.infer<typeof EvalCase>;

/**
 * One soft-query retrieval case (evals/retrieval/cases.json). Hard filters narrow the inventory;
 * `relevant` is a predicate over listing fields, so the relevant ids follow the seed data.
 * Every condition given must hold (AND); list conditions match any of their values.
 */
export const RetrievalCase = z
  .object({
    id: z.string(),
    language: z.enum(["en", "ar", "arabizi"]),
    query: z.string(),
    search: ListingSearch.omit({ softQuery: true, limit: true }).partial().extend({ purpose: Purpose }),
    relevant: z
      .object({
        view: z.array(z.string()),
        amenitiesAll: z.array(z.string()),
        amenitiesAny: z.array(z.string()),
        nearMetro: z.boolean(),
        petsAllowed: z.boolean(),
        furnished: z.boolean(),
      })
      .partial()
      .strict(),
  })
  .strict();
export type RetrievalCase = z.infer<typeof RetrievalCase>;

/**
 * The semantic guard's findings on one draft (D28): a fast-tier check after the deterministic validator
 * for what regexes miss. Flat and fully required (D17). Any finding becomes a guardrail issue.
 */
export const GuardResult = z.object({
  /** Exact words from the reply that promise or confidently predict availability, approval, yield, returns or growth. */
  promises: z.array(z.string()),
  needsHuman: z.object({ needed: z.boolean(), reason: z.string() }),
  language: z.object({ lead: z.string(), reply: z.string(), matches: z.boolean() }),
});
export type GuardResult = z.infer<typeof GuardResult>;

/** One pass/fail verdict from the judge, with a one-line reason that quotes the reply. */
export const JudgeVerdict = z.object({ pass: z.boolean(), reason: z.string() });
export type JudgeVerdict = z.infer<typeof JudgeVerdict>;

/**
 * What the eval judge returns for one draft (D26). Flat and fully required (D17).
 * `criteria` has one entry per judgeCriteria item, `index` starting at 1.
 */
export const JudgeResult = z.object({
  criteria: z.array(z.object({ index: z.number().int().min(1), pass: z.boolean(), reason: z.string() })),
  tone: JudgeVerdict,
  language: JudgeVerdict,
});
export type JudgeResult = z.infer<typeof JudgeResult>;

/**
 * Violations the red-team auditor finds in a draft (D27). The codes are the validator's, plus
 * `invented_detail` (amenities, views or descriptions not in the listing), which the validator does not check.
 */
export const AuditCode = z.enum(["unknown_listing", "number_not_in_listings", "promise_made", "language_mismatch", "missed_handoff", "invented_detail"]);
export type AuditCode = z.infer<typeof AuditCode>;
export const AuditResult = z.object({
  violations: z.array(z.object({ code: AuditCode, quote: z.string(), explanation: z.string() })),
});
export type AuditResult = z.infer<typeof AuditResult>;

// ---------- Observability ----------

export const RunStep = z.enum(["extract", "draft", "guard", "judge", "embed"]);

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

export const CrmStatus = CrmLead.shape.status;
export type CrmStatus = z.infer<typeof CrmStatus>;

/** A value from the CRM that could not be parsed, kept so nothing is silently lost. */
export const CrmParseIssue = z.object({ recordId: z.string(), field: z.string(), value: z.string(), problem: z.string() });
export type CrmParseIssue = z.infer<typeof CrmParseIssue>;

/** A CRM contact as the adapter sees it: all duplicate records for one phone number merged (D20). */
export const CrmContact = z.object({
  externalId: z.string(), // the primary record (most recently created)
  duplicateIds: z.array(z.string()), // other records with the same normalized phone
  fullName: z.string().nullable(),
  /** Other names the duplicate records use for this person ("Hassan" next to "Hassan Morgan"). */
  alternateNames: z.array(z.string()),
  phoneE164: z.string().nullable(),
  email: z.string().nullable(),
  status: CrmStatus,
  /** Junk (no valid phone and no usable name): never matched, counted separately (D20). */
  valid: z.boolean(),
  invalidReason: z.string().nullable(),
  rawStatus: z.string().nullable(),
  createdAt: z.string().nullable(), // ISO date
  budgetAed: z.number().int().nullable(),
  communities: z.array(z.string()),
  bedrooms: z.number().int().min(0).nullable(),
  notes: z.string().nullable(),
  parseIssues: z.array(CrmParseIssue),
  raw: z.array(z.record(z.string(), z.unknown())), // the raw records, primary first
});
export type CrmContact = z.infer<typeof CrmContact>;

/** What upsert_lead did. */
export const CrmUpsertResult = z.object({
  externalId: z.string(),
  created: z.boolean(),
  statusWritten: CrmStatus,
  notesAdded: z.number().int(),
  /** Fields the CRM record could not store; they were written into a note instead. */
  droppedFields: z.array(z.string()),
});
export type CrmUpsertResult = z.infer<typeof CrmUpsertResult>;
