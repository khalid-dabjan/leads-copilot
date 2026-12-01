import { describe, expect, it } from "vitest";
import { LeadProfile, LeadProfilePatch } from "./schemas.js";

describe("LeadProfilePatch (D11)", () => {
  it("contains only the fields that were given, with no defaults filled in", () => {
    expect(LeadProfilePatch.parse({ budgetMaxAed: 1 })).toEqual({ budgetMaxAed: 1 });
  });

  it("parses an empty patch to an empty object", () => {
    expect(LeadProfilePatch.parse({})).toEqual({});
  });

  it("still validates the fields it holds", () => {
    expect(LeadProfilePatch.safeParse({ intent: "lease" }).success).toBe(false);
    expect(LeadProfilePatch.safeParse({ bedroomsMin: -1 }).success).toBe(false);
  });

  it("does not change LeadProfile defaults", () => {
    expect(LeadProfile.parse({}).intent).toBe("unknown");
  });
});
