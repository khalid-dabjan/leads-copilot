import { LeadProfile } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { buildCrmLead, summarizeProfile } from "./crm-lead.js";

const full = LeadProfile.parse({
  name: "Emily",
  intent: "rent",
  communities: ["Arabian Ranches"],
  propertyTypes: ["townhouse"],
  bedroomsMin: 3,
  bedroomsMax: 3,
  budgetMaxAed: 240_000,
  moveIn: "2027-02-28",
  petsAllowed: true,
});

describe("summarizeProfile", () => {
  it("writes a short, stable summary", () => {
    expect(summarizeProfile(full)).toBe(
      ["Wants to rent a 3-bedroom townhouse in Arabian Ranches.", "Budget up to AED 240,000 per year.", "Move-in: 28 February 2027.", "Needs: pet friendly."].join("\n"),
    );
    expect(summarizeProfile(full)).toBe(summarizeProfile(LeadProfile.parse({ ...full })));
  });

  it("lists what is still unknown, and handles an empty profile", () => {
    expect(summarizeProfile(LeadProfile.parse({ intent: "rent", communities: ["Jumeirah Village Circle"] }))).toContain("Still unknown: bedrooms, budget, move-in date.");
    expect(summarizeProfile(LeadProfile.parse({}))).toBe("No requirements captured yet.");
  });

  it("says 'about' for an approximate budget", () => {
    expect(summarizeProfile(LeadProfile.parse({ intent: "rent", budgetMaxAed: 125_000, budgetIsApproximate: true }))).toContain("Budget about AED 125,000 per year.");
  });

  it("contains no em dashes", () => {
    expect(summarizeProfile(full)).not.toContain("—");
  });
});

describe("buildCrmLead", () => {
  it("is qualified when the required fields are known, contacted otherwise", () => {
    const base = { phoneE164: "+971501110001", name: null, lastContactAt: "2026-12-01T09:00:00Z" };
    expect(buildCrmLead({ ...base, profile: full })).toMatchObject({ status: "qualified", fullName: "Emily", phoneE164: "+971501110001", summary: summarizeProfile(full) });
    expect(buildCrmLead({ ...base, name: "Sam", profile: LeadProfile.parse({ intent: "rent" }) })).toMatchObject({ status: "contacted", fullName: "Sam" });
  });
});
