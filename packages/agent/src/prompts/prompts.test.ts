import { describe, expect, it } from "vitest";
import { TEST_TODAY, arrCard, emptyProfile, inbound, outbound, testAgency } from "../testing/fixtures.js";
import { DRAFT_PROMPT_VERSION, buildDraftSystem, buildDraftUser } from "./draft.js";
import { EXTRACT_PROMPT_VERSION, buildExtractSystem, buildExtractUser } from "./extract.js";
import { formatDate, formatListingForDraft, formatQuarter } from "./format.js";

describe("prompts", () => {
  it("carry version strings", () => {
    expect(EXTRACT_PROMPT_VERSION).toMatch(/^extract\.v\d+$/);
    expect(DRAFT_PROMPT_VERSION).toMatch(/^draft\.v\d+$/);
  });

  it("contain no em dashes (style rule)", () => {
    const texts = [
      buildExtractSystem({ today: TEST_TODAY, communities: ["Mirdif"] }),
      buildExtractUser({ profile: emptyProfile, messages: [inbound("hi")] }),
      buildDraftSystem({ today: TEST_TODAY, agency: testAgency }),
      ...(["ask", "recommend", "propose_viewing", "handoff", "close"] as const).map((action) =>
        buildDraftUser({
          today: TEST_TODAY,
          agency: testAgency,
          profile: emptyProfile,
          action,
          handoffReason: null,
          missingFields: [],
          listings: [],
          notes: [],
          messages: [inbound("hi")],
        }),
      ),
    ];
    for (const t of texts) expect(t).not.toContain("—");
  });

  it("ask for the soft query in English (extract.v2)", () => {
    expect(buildExtractSystem({ today: TEST_TODAY, communities: [] })).toMatch(/softQuery:.*Always write it in English/);
  });

  it("label lead and agent messages", () => {
    const user = buildExtractUser({ profile: emptyProfile, messages: [inbound("hello"), outbound("hi there")] });
    expect(user).toContain("[lead] hello\n[agent] hi there");
  });

  it("format listings with exact price, size and off-plan handover", () => {
    expect(formatListingForDraft(arrCard)).toMatchObject({
      price: "AED 227,000 per year",
      size: "2,450 sqft",
      bedrooms: "3-bedroom",
      status: "ready",
      availableFrom: "28 February 2027",
    });
    expect(
      formatListingForDraft({ ...arrCard, purpose: "sale", bedrooms: 0, priceAed: 1_195_000, cheques: null, completionStatus: "off_plan", handoverQuarter: "2027-Q4", availableFrom: null }),
    ).toMatchObject({ price: "AED 1,195,000", bedrooms: "studio", status: "off-plan, expected handover Q4 2027" });
  });
});

describe("date formats", () => {
  it("formats ISO dates and quarters for people", () => {
    expect(formatDate("2027-02-28")).toBe("28 February 2027");
    expect(formatDate("2027-01-01")).toBe("1 January 2027");
    expect(formatDate("ASAP")).toBe("ASAP");
    expect(formatQuarter("2027-Q1")).toBe("Q1 2027");
    expect(formatQuarter("soon")).toBe("soon");
  });
});
