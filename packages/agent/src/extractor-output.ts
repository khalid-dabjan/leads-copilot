import {
  ListingSearch,
  type ExtractionResult,
  type ExtractorOutput,
  type LeadProfile,
  type LeadProfilePatch,
} from "@lead-copilot/shared";
import { moveInDate } from "./profile.js";

/** "Around 125k" allows this much above the stated budget. */
export const APPROXIMATE_BUDGET_MARGIN = 0.1;

const triState = (v: "yes" | "no" | "unknown"): boolean | undefined => (v === "yes" ? true : v === "no" ? false : undefined);
const num = (v: number): number | undefined => (v < 0 ? undefined : v);
const str = (v: string): string | undefined => (v.trim() === "" ? undefined : v.trim());
const list = <T>(v: T[]): T[] | undefined => (v.length === 0 ? undefined : v);
const known = <T extends string>(v: T): Exclude<T, "unknown"> | undefined => (v === "unknown" ? undefined : (v as Exclude<T, "unknown">));

/** Sentinels ("", -1, [], "unknown") mean "not learned this turn" and are left out of the patch. */
export function toProfilePatch(o: ExtractorOutput): LeadProfilePatch {
  const patch: LeadProfilePatch = {
    name: str(o.name),
    language: o.language,
    intent: known(o.intent),
    buyerType: known(o.buyerType),
    communities: list(o.communities),
    propertyTypes: list(o.propertyTypes),
    bedroomsMin: num(o.bedroomsMin),
    bedroomsMax: num(o.bedroomsMax),
    budgetMinAed: num(o.budgetMinAed),
    budgetMaxAed: num(o.budgetMaxAed),
    // Only when this turn gave a budget: later turns keep how the lead first put it.
    budgetIsApproximate: num(o.budgetMaxAed) !== undefined || num(o.budgetMinAed) !== undefined ? o.budgetIsApproximate : undefined,
    moveIn: str(o.moveIn),
    financing: known(o.financing),
    mortgagePreApproved: triState(o.mortgagePreApproved),
    chequesPreferred: o.chequesPreferred >= 1 && o.chequesPreferred <= 12 ? o.chequesPreferred : undefined,
    furnished: triState(o.furnished),
    petsAllowed: triState(o.petsAllowed),
    mustHaves: list(o.mustHaves),
    niceToHaves: list(o.niceToHaves),
    enquiredListingRef: str(o.enquiredListingRef)?.toUpperCase(),
    notes: str(o.notes),
  };
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as LeadProfilePatch;
}

export type SearchHints = Pick<ExtractorOutput, "budgetIsApproximate" | "completionStatus" | "nearMetro" | "softQuery">;

/**
 * The listing search, built from the merged profile rather than by the model, so hard constraints
 * (purpose, budget, bedrooms, community) are exactly what was extracted (D4, D17).
 * Returns null when the intent is unknown: there is nothing to search for.
 */
export function buildSearch(profile: LeadProfile, hints: SearchHints): ListingSearch | null {
  if (profile.intent === "unknown") return null;
  const cap = profile.budgetMaxAed;
  const date = profile.intent === "rent" ? moveInDate(profile) : null;
  return ListingSearch.parse({
    purpose: profile.intent === "rent" ? "rent" : "sale",
    communities: profile.communities,
    propertyTypes: profile.propertyTypes,
    bedroomsMin: profile.bedroomsMin,
    bedroomsMax: profile.bedroomsMax,
    priceMinAed: profile.budgetMinAed,
    // From the profile, not this turn's hint: "around 125k" stays approximate on later turns.
    priceMaxAed: cap === null ? null : profile.budgetIsApproximate ? Math.round(cap * (1 + APPROXIMATE_BUDGET_MARGIN)) : cap,
    completionStatus: hints.completionStatus === "any" ? null : hints.completionStatus === "ready_only" ? "ready" : hints.completionStatus,
    completionStrict: hints.completionStatus === "ready_only",
    furnished: profile.furnished,
    // "No pets" is not a reason to exclude pet-friendly listings.
    petsAllowed: profile.petsAllowed === true ? true : null,
    nearMetro: hints.nearMetro ? true : null,
    availableBy: date,
    moveInDate: date,
    softQuery: hints.softQuery.trim() || null,
  });
}

/** The shared ExtractionResult the rest of the agent works with. */
export function toExtractionResult(o: ExtractorOutput, merged: LeadProfile, missingFields: string[]): ExtractionResult {
  const needsSearch = o.action === "recommend" || o.action === "propose_viewing";
  const handoffReason = o.action !== "handoff" ? null : o.handoffReason === "none" ? "low_confidence" : o.handoffReason;
  return {
    profilePatch: toProfilePatch(o),
    action: o.action,
    handoffReason,
    missingFields,
    search: needsSearch ? buildSearch(merged, o) : null,
    confidence: o.confidence,
  };
}
