import { CrmLead, type CrmStatus, type LeadProfile } from "@lead-copilot/shared";
import { formatDate } from "./prompts/format.js";
import { missingFields } from "./profile.js";

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;

/** Plain words for the fields a lead still has to tell us, as an agent would write them. */
const MISSING_LABEL: Record<string, string> = {
  intent: "rent or buy",
  communities: "area",
  bedroomsMin: "bedrooms",
  budgetMaxAed: "budget",
  moveIn: "move-in date",
  financing: "cash or mortgage",
  buyerType: "investor or end user",
};
const bedroomText = (min: number | null, max: number | null) => {
  const one = (n: number) => (n === 0 ? "studio" : `${n}-bedroom`);
  if (min === null && max === null) return null;
  if (min !== null && max !== null && min !== max) return `${min} to ${max} bedrooms`;
  return one((min ?? max) as number);
};

/**
 * A short, deterministic summary of what the lead wants, for the CRM note (M2: no model call).
 * The same profile always gives the same text, so the note is only re-added when something changed.
 */
export function summarizeProfile(p: LeadProfile): string {
  const lines: string[] = [];
  const what = [bedroomText(p.bedroomsMin, p.bedroomsMax), p.propertyTypes.join(" or ") || null].filter(Boolean).join(" ");
  const verb = p.intent === "rent" ? "Wants to rent" : p.intent === "buy" ? "Wants to buy" : "Looking for";
  const where = p.communities.length > 0 ? ` in ${p.communities.join(" or ")}` : "";
  if (what || where || p.intent !== "unknown") lines.push(`${verb}${what ? ` a ${what}` : " a property"}${where}.`);
  if (p.budgetMaxAed !== null) {
    const lead = p.budgetIsApproximate ? "about " : p.budgetMinAed !== null ? "" : "up to ";
    const range = p.budgetMinAed !== null ? `${aed(p.budgetMinAed)} to ${aed(p.budgetMaxAed)}` : aed(p.budgetMaxAed);
    lines.push(`Budget ${lead}${range}${p.intent === "rent" ? " per year" : ""}.`);
  }
  if (p.moveIn) lines.push(`Move-in: ${formatDate(p.moveIn)}.`);
  if (p.intent === "buy") {
    const fin = [p.financing !== "unknown" ? p.financing : null, p.mortgagePreApproved ? "pre-approved" : null, p.buyerType !== "unknown" ? p.buyerType.replace("_", " ") : null].filter(Boolean);
    if (fin.length > 0) lines.push(`Buyer: ${fin.join(", ")}.`);
  }
  const needs = [p.petsAllowed ? "pet friendly" : null, p.furnished === true ? "furnished" : p.furnished === false ? "unfurnished" : null, p.chequesPreferred ? `${p.chequesPreferred} cheque(s)` : null, ...p.mustHaves].filter(Boolean);
  if (needs.length > 0) lines.push(`Needs: ${needs.join(", ")}.`);
  if (p.niceToHaves.length > 0) lines.push(`Nice to have: ${p.niceToHaves.join(", ")}.`);
  if (p.enquiredListingRef) lines.push(`Asked about ${p.enquiredListingRef}.`);
  const missing = p.intent === "unknown" ? [] : missingFields(p);
  if (missing.length > 0) lines.push(`Still unknown: ${missing.map((f) => MISSING_LABEL[f] ?? f).join(", ")}.`);
  return lines.join("\n") || "No requirements captured yet.";
}

/** The lead record the caller syncs on approval. Contacted until the required fields are known, then qualified. */
export function buildCrmLead(input: { profile: LeadProfile; phoneE164: string; name: string | null; lastContactAt: string; status?: CrmStatus }): CrmLead {
  const { profile } = input;
  const qualified = profile.intent !== "unknown" && missingFields(profile).length === 0;
  return CrmLead.parse({
    externalId: null,
    fullName: profile.name ?? input.name,
    phoneE164: input.phoneE164,
    email: null,
    status: input.status ?? (qualified ? "qualified" : "contacted"),
    assignedAgentId: null,
    profile,
    summary: summarizeProfile(profile),
    lastContactAt: input.lastContactAt,
  });
}
