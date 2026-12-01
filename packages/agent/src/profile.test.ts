import { LeadProfile } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { mergeProfile, missingFields, moveInDate } from "./profile.js";

describe("mergeProfile", () => {
  const known = LeadProfile.parse({ intent: "rent", communities: ["Al Barsha"], bedroomsMin: 2, name: "Rahul" });

  it("keeps fields the patch does not mention", () => {
    expect(mergeProfile(known, { budgetMaxAed: 120_000 })).toEqual({ ...known, budgetMaxAed: 120_000 });
  });

  it("replaces arrays and allows explicit nulls", () => {
    const merged = mergeProfile(known, { communities: ["Mirdif"], name: null });
    expect(merged.communities).toEqual(["Mirdif"]);
    expect(merged.name).toBeNull();
  });
});

describe("missingFields", () => {
  it("asks for intent first", () => {
    expect(missingFields(LeadProfile.parse({}))).toEqual(["intent"]);
  });

  it("lists the required fields for renting that are still unknown", () => {
    expect(missingFields(LeadProfile.parse({ intent: "rent", communities: ["Jumeirah Village Circle"] }))).toEqual([
      "bedroomsMin",
      "budgetMaxAed",
      "moveIn",
    ]);
  });

  it("treats 'unknown' enums as missing for buyers", () => {
    const p = LeadProfile.parse({ intent: "buy", communities: ["Dubai Hills Estate"], bedroomsMin: 4, budgetMaxAed: 7_000_000 });
    expect(missingFields(p)).toEqual(["financing", "buyerType"]);
  });

  it("counts a studio (0 bedrooms) as known", () => {
    expect(missingFields(LeadProfile.parse({ intent: "rent", communities: ["Mirdif"], bedroomsMin: 0, budgetMaxAed: 1, moveIn: "ASAP" }))).toEqual([]);
  });
});

describe("moveInDate", () => {
  it("returns ISO dates only", () => {
    expect(moveInDate(LeadProfile.parse({ moveIn: "2027-02-28" }))).toBe("2027-02-28");
    expect(moveInDate(LeadProfile.parse({ moveIn: "ASAP" }))).toBeNull();
  });
});
