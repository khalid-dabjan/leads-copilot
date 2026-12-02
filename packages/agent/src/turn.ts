import {
  AgentTurn,
  ListingCard,
  type Agency,
  type AgentAction,
  type ChatMessage,
  type DraftResult,
  type ExtractionResult,
  type GuardrailIssue,
  type GuardrailResult,
  type HandoffReason,
  type InventorySearchResult,
  type LeadProfile,
  type ListingSearch,
  type QueryEmbedding,
  type RunLog,
} from "@lead-copilot/shared";
import { greetingName } from "./contact-name.js";
import { guardIssues, semanticGuard } from "./guard.js";
import { draft } from "./draft.js";
import { extract } from "./extract.js";
import { detectHandoffTrigger, validateDraft, type ValidateInput } from "./guardrails/index.js";
import { formatQuarter } from "./prompts/format.js";
import { EmbedCallError, QUERY_TEXT_VERSION, type LoggedEmbedder } from "./embeddings/index.js";
import type { LlmConfig, LoggedClient } from "./llm/index.js";
import type { InventoryTools } from "./tools/tools.js";

/** Below this extractor confidence, a human takes over. */
export const LOW_CONFIDENCE = 0.5;
/** One draft plus one regeneration after a guardrail failure, then handoff (D6). */
export const MAX_DRAFT_ATTEMPTS = 2;
/** The drafter sees at most this many listings. */
export const MAX_LISTINGS = 3;

export type TurnDeps = {
  llm: LoggedClient;
  config: LlmConfig;
  tools: InventoryTools;
  /** Embeds soft queries for semantic ranking. Without it, results use the default ranking. */
  embedder?: LoggedEmbedder;
  /** Injected for deterministic tests. Defaults to crypto.randomUUID. */
  newId?: () => string;
  /** Replaces the drafter. Evals only: red-team mode passes a careless drafter (D27). Production never sets it. */
  drafter?: typeof draft;
  /** Run the semantic guard after the deterministic validator (D28). Default true; scripted unit tests turn it off. */
  semanticGuard?: boolean;
  /** Sees every draft attempt and what the validator said about it. Evals only (D27): measures the guardrails. */
  onDraftAttempt?: (event: DraftAttemptEvent) => void;
};

/** One draft attempt with everything the validator saw, so an eval can re-run or audit it. */
export type DraftAttemptEvent = {
  runId: string;
  attempt: number;
  draft: DraftResult;
  issues: GuardrailIssue[];
  context: Omit<ValidateInput, "draft"> & { notes: string[] };
};

export type TurnInput = {
  conversationId: string | null;
  /** ISO date. Tests and /case runs pass a fixed date; live chat passes the real one. */
  today: string;
  agency: Pick<Agency, "name" | "toneGuide">;
  profile: LeadProfile;
  /** The whole conversation so far, oldest first. The last message is the lead's. */
  messages: ChatMessage[];
  /**
   * WhatsApp contact display name, if any (D29). Used to greet the lead only when it looks like a real
   * first name and the lead has not stated a name. Never written into the profile.
   */
  contactName?: string | null;
};

export type TurnOutput = {
  turn: AgentTurn;
  runs: RunLog[];
  /** What the extractor returned, for display and evals. Null when extraction failed. */
  extraction: ExtractionResult | null;
  /** How the listing search ranked its results, when a search ran. */
  search: SearchInfo | null;
  /** The listings the drafter was given (what the console's Listings tab shows). */
  listings: ListingCard[];
  /** Notes the drafter was given about listings it may not cite (e.g. a reserved one). */
  notes: string[];
};

export type SearchInfo = { ranking: InventorySearchResult["ranking"]; rankingNote: string | null };

/**
 * One agent turn: extract, apply deterministic handoff triggers, look up listings, draft, validate,
 * regenerate once on a guardrail failure, then hand off. Pure apart from the injected tools and model.
 */
export async function runTurn(deps: TurnDeps, input: TurnInput): Promise<TurnOutput> {
  const { llm, config, tools } = deps;
  const runId = (deps.newId ?? (() => crypto.randomUUID()))();
  const ids = { runId, conversationId: input.conversationId };
  const runs: RunLog[] = [];
  const leadMessages = input.messages.filter((m) => m.direction === "inbound").map((m) => m.body);

  const [communities, knownBuildings] = await Promise.all([tools.listCommunities(), tools.listBuildings()]);

  /** Embed a soft query; on failure or timeout, log it and fall back to the default ranking (D19). */
  const embedQuery = async (text: string): Promise<QueryEmbedding | null> => {
    if (!deps.embedder) return null;
    try {
      const { vectors, log } = await deps.embedder.embed([text], "query", { ...ids, promptVersion: QUERY_TEXT_VERSION });
      runs.push(log);
      const vector = vectors[0];
      return vector ? { model: deps.embedder.model, vector } : null;
    } catch (err) {
      if (err instanceof EmbedCallError) {
        runs.push(err.log);
        return null;
      }
      throw err;
    }
  };

  // 1. Extract.
  const extracted = await extract(llm, config, { ...ids, today: input.today, communities, profile: input.profile, messages: input.messages });
  runs.push(...extracted.logs);
  if (!extracted.ok) {
    return finish(runs, null, { runId, action: "handoff", handoffReason: "low_confidence", profile: input.profile, draft: null, listingsConsidered: [], guardrails: noDraft() });
  }
  const { profile } = extracted.value;
  const extraction = extracted.value.result;

  // 2. Decide: deterministic triggers override the model (D14), then the confidence floor.
  const decided = decideAction(extraction, leadMessages.at(-1) ?? "");
  let action = decided.action;
  const handoffReason = decided.handoffReason;

  if (action === "close") {
    return finish(runs, extraction, { runId, action, handoffReason: null, profile, draft: null, listingsConsidered: [], guardrails: noDraft() });
  }

  // 3. Listings and notes for the drafter.
  const { listings, notes, search, enquiredInactive } =
    action === "recommend" || action === "propose_viewing"
      ? await gatherListings(tools, action, profile, extraction, embedQuery)
      : { listings: [], notes: [], search: null, enquiredInactive: false };
  // No viewing of a listing that is reserved, off the market or unknown: offer alternatives instead.
  if (action === "propose_viewing" && enquiredInactive) action = "recommend";
  const listingsConsidered = listings.map((l) => l.id);

  // 4. Draft, validate, regenerate once.
  let issues: GuardrailIssue[] = [];
  for (let attempt = 1; attempt <= MAX_DRAFT_ATTEMPTS; attempt++) {
    const drafted = await (deps.drafter ?? draft)(llm, config, {
      ...ids,
      draftAttempt: attempt,
      today: input.today,
      agency: input.agency,
      profile,
      action,
      handoffReason,
      missingFields: extraction.missingFields,
      listings,
      notes,
      messages: input.messages,
      leadFirstName: greetingName(profile.name, input.contactName),
      ...(issues.length > 0 ? { previousIssues: issues } : {}),
    });
    if (!drafted.ok) {
      runs.push(...drafted.logs);
      // The drafter failed twice (parse or API errors): a human takes over.
      return finish(runs, extraction, {
        runId,
        action: "handoff",
        handoffReason: handoffReason ?? "low_confidence",
        profile,
        draft: null,
        listingsConsidered,
        guardrails: { passed: false, issues, attempts: attempt },
      }, { search, listings, notes });
    }

    issues = validateDraft({ draft: drafted.value, action, profile, listingsThisTurn: listings, knownBuildings, leadMessages, knownCommunities: communities });
    // Semantic guard (D28) after the deterministic validator passes: promises, a lead who needs a person, language.
    // A failed guard call does not block the draft (fail open): the validator passed and a person reviews every draft.
    let guardLogs: RunLog[] = [];
    if (issues.length === 0 && deps.semanticGuard !== false) {
      const guarded = await semanticGuard(llm, config, { ...ids, attempt, messages: input.messages, reply: drafted.value.reply });
      guardLogs = guarded.logs;
      if (guarded.ok) issues = guardIssues(guarded.value, action);
    }
    deps.onDraftAttempt?.({ runId, attempt, draft: drafted.value, issues, context: { action, profile, listingsThisTurn: listings, knownBuildings, leadMessages, knownCommunities: communities, notes } });
    if (issues.length === 0) {
      runs.push(...drafted.logs, ...guardLogs);
      return finish(runs, extraction, { runId, action, handoffReason, profile, draft: drafted.value, listingsConsidered, guardrails: { passed: true, issues: [], attempts: attempt } }, { search, listings, notes });
    }
    runs.push(...markGuardrailFail(drafted.logs, issues), ...guardLogs);
  }

  // 5. Both drafts failed the guardrails: hand off without a draft. A handoff keeps its original reason.
  return finish(runs, extraction, {
    runId,
    action: "handoff",
    handoffReason: action === "handoff" && handoffReason ? handoffReason : "guardrail_failed",
    profile,
    draft: null,
    listingsConsidered,
    guardrails: { passed: false, issues, attempts: MAX_DRAFT_ATTEMPTS },
  }, { search, listings, notes });
}

export function decideAction(extraction: ExtractionResult, latestLeadMessage: string): { action: AgentAction; handoffReason: HandoffReason | null } {
  if (extraction.action === "handoff") return { action: "handoff", handoffReason: extraction.handoffReason ?? "low_confidence" };
  const trigger = detectHandoffTrigger(latestLeadMessage);
  if (trigger) return { action: "handoff", handoffReason: trigger.reason };
  if (extraction.action !== "close" && extraction.confidence < LOW_CONFIDENCE) return { action: "handoff", handoffReason: "low_confidence" };
  return { action: extraction.action, handoffReason: null };
}

/**
 * The listings the drafter may mention, plus notes about listings it may not (e.g. reserved).
 * - A listing the lead asked about comes first when it is active. If it is not, the drafter gets a note instead.
 * - Alternatives come from the search, but only when it has a real constraint: a search with only a
 *   purpose would return random listings next to the one the lead asked about.
 * - For a viewing request on an active listing, that listing is the whole answer.
 */
async function gatherListings(
  tools: InventoryTools,
  action: "recommend" | "propose_viewing",
  profile: LeadProfile,
  extraction: ExtractionResult,
  embedQuery: (text: string) => Promise<QueryEmbedding | null>,
): Promise<{ listings: ListingCard[]; notes: string[]; search: SearchInfo | null; enquiredInactive: boolean }> {
  const notes: string[] = [];
  let info: SearchInfo | null = null;
  const listings: ListingCard[] = [];
  const ref = profile.enquiredListingRef;
  const refIsNew = extraction.profilePatch.enquiredListingRef !== undefined;

  let enquiredActive = false;
  let enquiredInactive = false;
  if (ref && (refIsNew || action === "propose_viewing")) {
    const listing = await tools.getListing(ref);
    if (listing?.status === "active") {
      enquiredActive = true;
      listings.push(ListingCard.parse(listing));
    } else {
      enquiredInactive = true;
      notes.push(listing ? `${ref} is no longer available.` : `${ref} is not in our current listings.`);
    }
  }

  const wantAlternatives = !(action === "propose_viewing" && enquiredActive);
  if (wantAlternatives && extraction.search && hasConstraint(extraction.search)) {
    const search = extraction.search;
    const queryEmbedding = search.softQuery ? await embedQuery(search.softQuery) : null;
    let result = await tools.searchListings({ search, queryEmbedding });
    // Ready vs off-plan is usually a preference, not a D4 hard constraint. When it empties the result, offer
    // the other kind as clearly labelled alternatives instead of nothing (D18). Not when the lead refused it.
    if (result.listings.length === 0 && search.completionStatus !== null && !search.completionStrict) {
      result = await tools.searchListings({ search: { ...search, completionStatus: null }, queryEmbedding });
      if (result.listings.length > 0) notes.push(completionFallbackNote(search.completionStatus, result.listings));
    }
    info = { ranking: result.ranking, rankingNote: result.rankingNote };
    const found = result.listings;
    for (const card of found) {
      if (!listings.some((l) => l.id === card.id)) listings.push(card);
    }
  }
  return { listings: listings.slice(0, MAX_LISTINGS), notes, search: info, enquiredInactive };
}

function completionFallbackNote(wanted: "ready" | "off_plan", found: ListingCard[]): string {
  const refs = found
    .slice(0, MAX_LISTINGS)
    .map((l) => (l.completionStatus === "off_plan" ? `${l.reference} (off-plan, expected handover ${l.handoverQuarter ? formatQuarter(l.handoverQuarter) : "not stated"})` : `${l.reference} (ready)`))
    .join(", ");
  const asked = wanted === "ready" ? "a ready property" : "an off-plan property";
  return `The lead asked for ${asked}, and nothing matches that. The listings below match everything else, so present them as alternatives, not as a match, and say plainly whether each is ready or off-plan: ${refs}.`;
}

function hasConstraint(s: ListingSearch): boolean {
  return s.communities.length > 0 || s.bedroomsMin !== null || s.bedroomsMax !== null || s.priceMaxAed !== null || s.propertyTypes.length > 0;
}

function markGuardrailFail(logs: RunLog[], issues: GuardrailIssue[]): RunLog[] {
  // The last log is the attempt whose draft was rejected; earlier ones (parse retries) keep their outcome.
  return logs.map((l, i) =>
    i === logs.length - 1 ? { ...l, outcome: "guardrail_fail", meta: { ...l.meta, issues: issues.map((x) => x.code), issueDetails: issues.map((x) => ({ code: x.code, detail: x.detail })) } } : l,
  );
}

/** Guardrail result for a turn that produced no draft (close, or the extractor failed). */
function noDraft(): GuardrailResult {
  return { passed: true, issues: [], attempts: 1 };
}

function finish(
  runs: RunLog[],
  extraction: ExtractionResult | null,
  turn: { runId: string; action: AgentAction; handoffReason: HandoffReason | null; profile: LeadProfile; draft: DraftResult | null; listingsConsidered: string[]; guardrails: GuardrailResult },
  context: { search: SearchInfo | null; listings: ListingCard[]; notes: string[] } = { search: null, listings: [], notes: [] },
): TurnOutput {
  return { turn: AgentTurn.parse(turn), runs, extraction, ...context };
}
