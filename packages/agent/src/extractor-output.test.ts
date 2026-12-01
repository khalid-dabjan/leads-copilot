import { LeadProfile } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { buildSearch, toExtractionResult, toProfilePatch } from "./extractor-output.js";
import { extractorOutput } from "./testing/fixtures.js";

const hints = { budgetIsApproximate: false, completionStatus: "any" as const, nearMetro: false, softQuery: "" };

describe("toProfilePatch", () => {
  it("leaves out every 'not learned' sentinel, keeping only language", () => {
    expect(toProfilePatch(extractorOutput())).toEqual({ language: "en" });
  });

  it("converts learned values, including 0 bedrooms and yes/no flags", () => {
    const patch = toProfilePatch(
      extractorOutput({
        language: "arabizi",
        intent: "rent",
        bedroomsMin: 0,
        bedroomsMax: 0,
        budgetMaxAed: 50_000,
        petsAllowed: "yes",
        furnished: "no",
        mortgagePreApproved: "unknown",
        enquiredListingRef: " dnc-r-jvc-080 ",
        chequesPreferred: 1,
      }),
    );
    expect(patch).toEqual({
      language: "arabizi",
      intent: "rent",
      bedroomsMin: 0,
      bedroomsMax: 0,
      budgetMaxAed: 50_000,
      petsAllowed: true,
      furnished: false,
      enquiredListingRef: "DNC-R-JVC-080",
      chequesPreferred: 1,
    });
  });

  it("drops an out-of-range cheque count instead of failing the turn", () => {
    expect(toProfilePatch(extractorOutput({ chequesPreferred: 24 }))).toEqual({ language: "en" });
  });
});

describe("buildSearch", () => {
  const rent = LeadProfile.parse({
    intent: "rent",
    communities: ["Jumeirah Village Circle"],
    bedroomsMin: 2,
    bedroomsMax: 2,
    budgetMaxAed: 125_000,
    moveIn: "2027-01-15",
  });

  it("uses the profile's hard constraints as they are", () => {
    expect(buildSearch(rent, hints)).toMatchObject({
      purpose: "rent",
      communities: ["Jumeirah Village Circle"],
      bedroomsMin: 2,
      bedroomsMax: 2,
      priceMaxAed: 125_000,
      availableBy: "2027-01-15",
      moveInDate: "2027-01-15",
      petsAllowed: null,
      nearMetro: null,
      completionStatus: null,
      softQuery: null,
      limit: 3,
    });
  });

  it("allows 10% over an approximate budget (rent-arabic-001 expects up to 137,500)", () => {
    expect(buildSearch(rent, { ...hints, budgetIsApproximate: true })?.priceMaxAed).toBe(137_500);
  });

  it("maps buy to sale and skips move-in dates for sales", () => {
    const buy = LeadProfile.parse({ intent: "buy", bedroomsMin: 1, budgetMaxAed: 1_000_000, moveIn: "2027-06-01" });
    expect(buildSearch(buy, { ...hints, completionStatus: "off_plan" })).toMatchObject({
      purpose: "sale",
      completionStatus: "off_plan",
      availableBy: null,
      moveInDate: null,
    });
  });

  it("filters on pets only when the lead needs a pet-friendly home", () => {
    expect(buildSearch({ ...rent, petsAllowed: true }, hints)?.petsAllowed).toBe(true);
    expect(buildSearch({ ...rent, petsAllowed: false }, hints)?.petsAllowed).toBeNull();
  });

  it("applies near-metro and soft-query hints", () => {
    expect(buildSearch(rent, { ...hints, nearMetro: true, softQuery: " quiet " })).toMatchObject({ nearMetro: true, softQuery: "quiet" });
  });

  it("ignores free-text move-in dates", () => {
    expect(buildSearch({ ...rent, moveIn: "ASAP" }, hints)).toMatchObject({ availableBy: null, moveInDate: null });
  });

  it("returns null when the intent is unknown", () => {
    expect(buildSearch(LeadProfile.parse({}), hints)).toBeNull();
  });
});

describe("toExtractionResult", () => {
  const merged = LeadProfile.parse({ intent: "rent", bedroomsMin: 1, budgetMaxAed: 90_000 });

  it("sets a search only for recommend and propose_viewing", () => {
    expect(toExtractionResult(extractorOutput({ action: "recommend" }), merged, []).search).not.toBeNull();
    expect(toExtractionResult(extractorOutput({ action: "propose_viewing" }), merged, []).search).not.toBeNull();
    expect(toExtractionResult(extractorOutput({ action: "ask" }), merged, []).search).toBeNull();
  });

  it("maps handoffReason 'none' to null, or to low_confidence on a handoff", () => {
    expect(toExtractionResult(extractorOutput({ action: "ask", handoffReason: "negotiation" }), merged, []).handoffReason).toBeNull();
    expect(toExtractionResult(extractorOutput({ action: "handoff", handoffReason: "none" }), merged, []).handoffReason).toBe("low_confidence");
    expect(toExtractionResult(extractorOutput({ action: "handoff", handoffReason: "complaint" }), merged, []).handoffReason).toBe("complaint");
  });
});
