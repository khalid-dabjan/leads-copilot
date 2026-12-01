import type { ChatMessage, ListingCard } from "@lead-copilot/shared";

/** Conversation as tagged lines. Shared by both prompts so the model sees one format. */
export function formatConversation(messages: ChatMessage[]): string {
  return messages.map((m) => `[${m.direction === "inbound" ? "lead" : "agent"}] ${m.body}`).join("\n");
}

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;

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
    status: l.completionStatus === "off_plan" ? `off-plan, expected handover ${l.handoverQuarter ?? "not stated"}` : "ready",
    ...(l.availableFrom ? { availableFrom: l.availableFrom } : {}),
    ...(l.view ? { view: l.view } : {}),
    nearMetro: l.nearMetro,
    petsAllowed: l.petsAllowed,
  };
}
