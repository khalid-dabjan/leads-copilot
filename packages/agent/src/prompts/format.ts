import type { ChatMessage, ListingCard } from "@lead-copilot/shared";

/** Conversation as tagged lines. Shared by both prompts so the model sees one format. */
export function formatConversation(messages: ChatMessage[]): string {
  return messages.map((m) => `[${m.direction === "inbound" ? "lead" : "agent"}] ${m.body}`).join("\n");
}

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2027-02-28" -> "28 February 2027". Returns the input unchanged if it is not an ISO date. */
export function formatDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : iso;
}

/** "2027-Q1" -> "Q1 2027". Returns the input unchanged if it is not in that form. */
export function formatQuarter(q: string): string {
  const m = /^(\d{4})-(Q[1-4])$/.exec(q);
  return m ? `${m[2]} ${m[1]}` : q;
}

/**
 * Compact listing for the drafter. Prices and sizes are pre-formatted so the model copies them
 * verbatim instead of rounding or converting (the guardrail checks the numbers).
 */
export function formatListingForDraft(l: ListingCard) {
  return {
    id: l.id,
    reference: l.reference,
    type: l.propertyType,
    community: l.community,
    building: l.building,
    bedrooms: l.bedrooms === 0 ? "studio" : `${l.bedrooms}-bedroom`,
    size: `${l.sizeSqft.toLocaleString("en-US")} sqft`,
    price: l.purpose === "rent" ? `${aed(l.priceAed)} per year` : aed(l.priceAed),
    purpose: l.purpose,
    ...(l.purpose === "rent" && l.cheques !== null ? { cheques: l.cheques } : {}),
    furnished: l.furnished,
    status: l.completionStatus === "off_plan" ? `off-plan, expected handover ${l.handoverQuarter ? formatQuarter(l.handoverQuarter) : "not stated"}` : "ready",
    ...(l.availableFrom ? { availableFrom: formatDate(l.availableFrom) } : {}),
    ...(l.view ? { view: l.view } : {}),
    nearMetro: l.nearMetro,
    petsAllowed: l.petsAllowed,
  };
}
