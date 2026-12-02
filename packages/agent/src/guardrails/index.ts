import type { AgentAction, DraftResult, GuardrailIssue, LeadProfile, ListingCard } from "@lead-copilot/shared";
import { languageProblem } from "./language.js";
import { extractFactMentions, findPricesInWords, hasAttributionWording, hasBudgetWording, matches, type FactMention } from "./numbers.js";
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
  /** Community names, which are never mistaken for an unknown building. */
  knownCommunities?: string[];
};

const LISTING_REF = /\b[A-Z]{2,5}-[A-Z]-[A-Z0-9]{2,4}-\d{2,4}\b/gi;
/** A reference written with spaces or without hyphens ("DNC R JVC 080", "DNCRJVC080"). Uppercase only, to avoid ordinary words. */
const LOOSE_REF = /\b([A-Z]{2,5})[\s-]?([RS])[\s-]?([A-Z]{2,4})[\s-]?(\d{2,4})\b/g;
/** Zero-width and other invisible characters, removed before checking for an empty reply. */
const INVISIBLE = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
/** A Title Case project name that is not in our inventory ("Marina Gate", "The Opus Residences"). */
const PROJECT_NAME = /\b((?:[A-Z][\w'’]*\s+){1,3}(?:Gate|Tower|Towers|Residences|Heights|Court|Place|Gardens|Terraces|Villas|Building))\b/g;

/** Deterministic checks on a draft (D6). Returns no issues when the draft may go to the agent. */
export function validateDraft(input: ValidateInput): GuardrailIssue[] {
  const { draft, action, profile, listingsThisTurn, knownBuildings, leadMessages, knownCommunities = [] } = input;
  const reply = draft.reply.replace(INVISIBLE, "");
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

  // The same rule for references written with spaces or without hyphens.
  for (const m of reply.matchAll(LOOSE_REF)) {
    if (/^[A-Z]{2,5}-[A-Z]-[A-Z0-9]{2,4}-\d{2,4}$/.test(m[0])) continue; // canonical form, checked above
    const ref = `${m[1]}-${m[2]}-${m[3]}-${m[4]}`;
    if (!citedRefs.has(ref) && !leadText.includes(ref.toLowerCase()) && !leadText.includes(m[0].toLowerCase())) {
      issue("unknown_listing", `Reply mentions ${m[0]} (${ref}), which is not a cited listing`);
    }
  }

  // Building names from the inventory must belong to a cited listing, or be named by the lead.
  for (const problem of buildingProblems(reply, cited, knownBuildings, leadText)) issue("unknown_listing", problem);
  // Project names that are not in the inventory at all ("Marina Gate").
  for (const problem of projectNameProblems(reply, cited, knownBuildings, knownCommunities, leadText)) issue("unknown_listing", problem);

  // Every price, size and bedroom count must match a cited listing.
  const leadFacts = leadMessages.flatMap((m) => extractFactMentions(m));
  for (const mention of extractFactMentions(reply)) {
    if (!factAllowed(mention, cited, profile, reply, leadFacts)) {
      issue("number_not_in_listings", `"${mention.raw}" (${mention.kind}) does not match any cited listing`);
    }
  }

  // Prices in words cannot be checked against a listing: ask for digits.
  for (const w of findPricesInWords(reply)) {
    issue("number_not_in_listings", `"${w.raw}" is a price written in words; write prices in digits exactly as in the listing`);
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

function factAllowed(mention: FactMention, cited: ListingCard[], profile: LeadProfile, reply: string, leadFacts: FactMention[]): boolean {
  const field = mention.kind === "price" ? "priceAed" : mention.kind === "size" ? "sizeSqft" : "bedrooms";
  if (cited.some((l) => matches(mention, l[field]))) return true;
  // The lead's own figure, attributed to them ("you mentioned 95k", "your 110k budget", "ذكرت ٦٠ ألف"): D13.
  const leadSaid = leadFacts.some((f) => f.kind === mention.kind && (matches(mention, f.value) || matches(f, mention.value)));
  if (leadSaid && hasAttributionWording(reply, mention)) return true;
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

function projectNameProblems(reply: string, cited: ListingCard[], knownBuildings: string[], communities: string[], leadText: string): string[] {
  const known = new Set([...knownBuildings.map(baseName), ...cited.map((l) => baseName(l.building))]);
  const communityNames = communities.map((c) => c.toLowerCase());
  const problems: string[] = [];
  for (const m of reply.matchAll(PROJECT_NAME)) {
    const name = m[1]!.replace(/^(?:The|A|An|Our|In|At|Near|And)\s+/, "").trim();
    const lower = name.toLowerCase();
    if (known.has(lower) || communityNames.some((c) => c === lower || c.includes(lower)) || leadText.includes(lower)) continue;
    problems.push(`Reply names "${name}", which is not a building or project in our listings`);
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
