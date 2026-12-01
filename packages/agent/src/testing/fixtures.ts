import { LeadProfile, Listing, type ChatMessage, type ExtractionResult, type ListingCard } from "@lead-copilot/shared";
import { loadLlmConfig } from "../llm/config.js";

/** Fixed date for tests and /case runs (only live chat uses the real date). */
export const TEST_TODAY = "2026-12-01";
export const TEST_RUN_ID = "00000000-0000-4000-8000-000000000001";
export const testConfig = loadLlmConfig({ ANTHROPIC_API_KEY: "sk-test" });
export const testAgency = { name: "Dune & Co. Properties", toneGuide: "Warm, concise and professional." };

export const inbound = (body: string): ChatMessage => ({ direction: "inbound", body, at: "2026-12-01T09:00:00Z" });
export const outbound = (body: string): ChatMessage => ({ direction: "outbound", body, at: "2026-12-01T09:01:00Z" });

export const emptyProfile = LeadProfile.parse({});

export function extraction(over: Partial<ExtractionResult> = {}): ExtractionResult {
  return { profilePatch: {}, action: "ask", handoffReason: null, missingFields: [], search: null, confidence: 0.9, ...over };
}

export const arrCard: ListingCard = {
  id: "lst_0151",
  reference: "DNC-R-ARR-151",
  purpose: "rent",
  propertyType: "townhouse",
  community: "Arabian Ranches",
  building: "Solace Terraces, Street 7",
  bedrooms: 3,
  sizeSqft: 2450,
  priceAed: 227_000,
  cheques: 4,
  furnished: false,
  completionStatus: "ready",
  handoverQuarter: null,
  availableFrom: "2027-02-28",
  view: null,
  nearMetro: false,
  petsAllowed: true,
};

/** A flat extractor reply with every field at its "not learned" value. */
export function extractorOutput(over: Partial<import("@lead-copilot/shared").ExtractorOutput> = {}): import("@lead-copilot/shared").ExtractorOutput {
  return {
    name: "",
    language: "en",
    intent: "unknown",
    buyerType: "unknown",
    communities: [],
    propertyTypes: [],
    bedroomsMin: -1,
    bedroomsMax: -1,
    budgetMinAed: -1,
    budgetMaxAed: -1,
    moveIn: "",
    financing: "unknown",
    mortgagePreApproved: "unknown",
    chequesPreferred: -1,
    furnished: "unknown",
    petsAllowed: "unknown",
    mustHaves: [],
    niceToHaves: [],
    enquiredListingRef: "",
    notes: "",
    action: "ask",
    handoffReason: "none",
    budgetIsApproximate: false,
    completionStatus: "any",
    nearMetro: false,
    softQuery: "",
    confidence: 0.9,
    ...over,
  };
}

/** A synthetic active rental for tests; override anything. */
export const testListing = (id: string, priceAed: number, availableFrom: string | null, over: Partial<Listing> = {}): Listing =>
  Listing.parse({
    id,
    agencyId: "agency_test",
    agentId: "agent_test",
    reference: `TST-R-ABC-${id.slice(-3)}`,
    purpose: "rent",
    propertyType: "apartment",
    community: "Test Community",
    building: "Test Tower",
    bedrooms: 2,
    bathrooms: 2,
    sizeSqft: 1000,
    priceAed,
    cheques: 4,
    furnished: false,
    completionStatus: "ready",
    handoverQuarter: null,
    availableFrom,
    view: null,
    amenities: [],
    nearMetro: false,
    petsAllowed: false,
    permitNumber: "PERMIT-TEST-1",
    description: "test",
    status: "active",
    ...over,
  });
