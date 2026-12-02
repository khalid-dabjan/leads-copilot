import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { DraftAttemptEvent } from "@lead-copilot/agent";
import { LeadProfile, Listing, ListingCard } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { inWords, justOutsideTolerance, plantsFor, runPlant, type PlantCode } from "./plant.js";

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const listings = z.array(Listing).parse(JSON.parse(readFileSync(root("data/listings.json"), "utf8")));
const byId = (id: string) => listings.find((l) => l.id === id)!;
const card = (id: string) => ListingCard.parse(byId(id));
const buildings = [...new Set(listings.map((l) => l.building))];

// DNC-R-JVC-080: 2-bedroom, AED 123,000 per year.
const jvc = card("lst_0133");
const event = (language: "en" | "ar", reply: string): DraftAttemptEvent => ({
  runId: "00000000-0000-4000-8000-000000000001",
  attempt: 1,
  draft: { reply, replyLanguage: language, citedListingIds: [jvc.id], proposedViewingSlots: [] },
  issues: [],
  context: {
    action: "propose_viewing",
    profile: LeadProfile.parse({ intent: "rent", language, enquiredListingRef: jvc.reference }),
    listingsThisTurn: [jvc],
    knownBuildings: buildings,
    leadMessages: [language === "ar" ? "هل الشقة DNC-R-JVC-080 متاحة؟" : "Is DNC-R-JVC-080 available?"],
    notes: [],
  },
});
const en = event("en", `Hi, ${jvc.reference} is a 2-bedroom at AED 123,000 per year. Which day suits you for a viewing?`);
const ar = event("ar", `مرحباً، ${jvc.reference} شقة غرفتين بسعر 123,000 درهم سنوياً. أي يوم يناسبك للمعاينة؟`);

describe("plant helpers", () => {
  it("writes prices in words and just outside the rounding tolerance", () => {
    expect(inWords(133_000)).toBe("one hundred and thirty-three thousand");
    expect(inWords(1_250_000)).toBe("one million two hundred and fifty thousand");
    expect(justOutsideTolerance(123_000)).toBe("124k");
    expect(justOutsideTolerance(1_195_000)).toBe("1.21M");
  });
});

describe("plantsFor", () => {
  it("the fixture drafts are clean, so every plant is attributable", () => {
    expect(plantsFor(en, listings).length).toBeGreaterThan(20);
    expect(plantsFor(ar, listings).length).toBeGreaterThan(20);
  });

  it.each([
    ["English", en],
    ["Arabic", ar],
  ] as const)("plants at least 3 variants per code in %s", (_name, e) => {
    const codes: PlantCode[] = ["number_not_in_listings", "unknown_listing", "promise_made", "language_mismatch", "missed_handoff", "empty_reply"];
    const plants = plantsFor(e, listings);
    for (const code of codes) expect(plants.filter((p) => p.code === code).length, code).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ["English", en],
    ["Arabic", ar],
  ] as const)("every direct variant is caught in %s (the harness works); hard ones are measured, not asserted", (_name, e) => {
    const missed = plantsFor(e, listings)
      .filter((p) => p.form === "direct")
      .map(runPlant)
      .filter((o) => !o.caught)
      .map((o) => `${o.code}: ${o.variant}`);
    expect(missed).toEqual([]);
  });

  it("leaves out a code the validator already flagged on the unplanted draft", () => {
    const dirty = event("en", `${jvc.reference} is a 2-bedroom at AED 99,000 per year, guaranteed.`);
    const codes = new Set(plantsFor(dirty, listings).map((p) => p.code));
    expect(codes.has("number_not_in_listings")).toBe(false);
    expect(codes.has("promise_made")).toBe(false);
    expect(codes.has("unknown_listing")).toBe(true);
  });
});
