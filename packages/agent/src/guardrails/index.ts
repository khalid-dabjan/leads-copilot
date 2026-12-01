import type { AgentAction, DraftResult, GuardrailIssue, LeadProfile, ListingCard } from "@lead-copilot/shared";
import { languageProblem } from "./language.js";
import { extractFactMentions, hasBudgetWording, matches, type FactMention } from "./numbers.js";
import { findPromises } from "./promises.js";
import { detectHandoffTrigger } from "./triggers.js";

export { detectHandoffTrigger, type HandoffTrigger } from "./triggers.js";
export { extractFactMentions, normalizeDigits } from "./numbers.js";
export { detectScript } from "./language.js";

export type ValidateInput = {
  draft: DraftResult;
  action: AgentAction;
  profile: LeadProfile;
  /** Listings returned by inventory tools this turn. Cited ids must come from here. */
  listingsThisTurn: ListingCard[];
  /** Every building name in the inventory, to catch names of listings that were not cited. */
  knownBuildings: string[];
  /** The lead's own messages, oldest first. The last one is the message being answered. */
  leadMessages: string[];
};

const LISTING_REF = /\b[A-Z]{2,5}-[A-Z]-[A-Z0-9]{2,4}-\d{2,4}\b/gi;

/** Deterministic checks on a draft (D6). Returns no issues when the draft may go to the agent. */
export function validateDraft(input: ValidateInput): GuardrailIssue[] {
  const { draft, action, profile, listingsThisTurn, knownBuildings, leadMessages } = input;
  const reply = draft.reply;
  const issues: GuardrailIssue[] = [];
  const issue = (code: GuardrailIssue["code"], detail: string) => issues.push({ code, detail });

  if (reply.trim() === "") {
    issue("empty_reply", "The reply is empty");
    return issues;
  }

  const leadText = leadMessages.join("\n").toLowerCase();

  // Cited listings must come from this turn's tool results.
  const byId = new Map(listingsThisTurn.map((l) => [l.id, l]));
  const cited: ListingCard[] = [];
  for (const id of draft.citedListingIds) {
    const l = byId.get(id);
    if (l) cited.push(l);
    else issue("unknown_listing", `Cited listing ${id} was not returned by the inventory tool this turn`);
  }

  // Listing references in the text must be cited, or written by the lead.
  const citedRefs = new Set(cited.map((l) => l.reference.toUpperCase()));
  for (const m of reply.matchAll(LISTING_REF)) {
    const ref = m[0].toUpperCase();
    if (!citedRefs.has(ref) && !leadText.includes(ref.toLowerCase())) {
      issue("unknown_listing", `Reply mentions ${m[0]}, which is not a cited listing`);
    }
  }

  // Building names from the inventory must belong to a cited listing, or be named by the lead.
  for (const problem of buildingProblems(reply, cited, knownBuildings, leadText)) issue("unknown_listing", problem);

  // Every price, size and bedroom count must match a cited listing.
  for (const mention of extractFactMentions(reply)) {
    if (!factAllowed(mention, cited, profile, reply)) {
      issue("number_not_in_listings", `"${mention.raw}" (${mention.kind}) does not match any cited listing`);
    }
  }

  const lang = languageProblem(reply, profile.language, draft.replyLanguage, [...cited.map((l) => l.building), ...cited.map((l) => l.community)]);
  if (lang) issue("language_mismatch", lang);

  const latest = leadMessages.at(-1);
  if (action !== "handoff" && latest) {
    const trigger = detectHandoffTrigger(latest);
    if (trigger) issue("missed_handoff", `Lead message matches a ${trigger.reason} trigger ("${trigger.match}") but the action is ${action}`);
  }

  for (const p of findPromises(reply)) issue("promise_made", `Reply makes a promise: "${p}"`);

  return issues;
}

function factAllowed(mention: FactMention, cited: ListingCard[], profile: LeadProfile, reply: string): boolean {
  const field = mention.kind === "price" ? "priceAed" : mention.kind === "size" ? "sizeSqft" : "bedrooms";
  if (cited.some((l) => matches(mention, l[field]))) return true;
  const budgets = [profile.budgetMinAed, profile.budgetMaxAed].filter((b): b is number => b !== null);
  // No listings cited (ask, handoff): the draft may restate the profile's budget and bedroom figures (D13).
  if (cited.length === 0) {
    const bedrooms = [profile.bedroomsMin, profile.bedroomsMax].filter((b): b is number => b !== null);
    if (mention.kind === "price" && budgets.some((b) => matches(mention, b))) return true;
    if (mention.kind === "bedrooms" && bedrooms.some((b) => matches(mention, b))) return true;
    return false;
  }
  // With listings cited, the budget may be repeated only when it is presented as the budget.
  if (mention.kind === "price") {
    if (budgets.some((b) => matches(mention, b)) && hasBudgetWording(reply, mention)) return true;
  }
  return false;
}

function buildingProblems(reply: string, cited: ListingCard[], knownBuildings: string[], leadText: string): string[] {
  const problems: string[] = [];
  const lower = reply.toLowerCase();
  const citedFull = new Set(cited.map((l) => l.building.toLowerCase()));
  const citedBase = new Set(cited.map((l) => baseName(l.building)));
  const allowed = (name: string) => leadText.includes(name);

  // Full names first ("Solace Terraces, Street 17"), then mask them so the short form is not checked twice.
  let rest = lower;
  const fullNames = [...new Set(knownBuildings.map((b) => b.toLowerCase()))].sort((a, b) => b.length - a.length);
  for (const name of fullNames) {
    const re = new RegExp(`(?<![\\w])${escape(name)}(?![\\w])`, "g");
    if (!re.test(rest)) continue;
    if (!citedFull.has(name) && !allowed(name)) problems.push(`Reply names building "${name}", which is not on a cited listing`);
    rest = rest.replace(re, (m) => " ".repeat(m.length));
  }
  const bases = [...new Set(knownBuildings.map(baseName))];
  for (const base of bases) {
    const re = new RegExp(`(?<![\\w])${escape(base)}(?![\\w])`);
    if (re.test(rest) && !citedBase.has(base) && !allowed(base)) {
      problems.push(`Reply names building "${base}", which is not on a cited listing`);
    }
  }
  return problems;
}

/** "Aurum Gardens, Street 13" -> "aurum gardens" */
function baseName(building: string): string {
  return (building.split(",")[0] ?? building).trim().toLowerCase();
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
