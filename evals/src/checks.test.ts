import { AgentTurn, EvalCase, LeadProfile, Listing, type DraftResult } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { checkCase, checkCitedListings, checkMustAskFor, checkProfile, checkReplyLanguage, judgeChecks } from "./checks.js";

const listing = (id: string, over: Partial<Listing> = {}): Listing =>
  Listing.parse({
    id,
    agencyId: "a",
    agentId: "b",
    reference: `TST-R-ABC-${id.slice(-3)}`,
    purpose: "rent",
    propertyType: "apartment",
    community: "Al Barsha",
    building: "T",
    bedrooms: 2,
    bathrooms: 2,
    sizeSqft: 1000,
    priceAed: 110_000,
    cheques: 4,
    furnished: false,
    completionStatus: "ready",
    handoverQuarter: null,
    availableFrom: "2027-01-10",
    view: null,
    amenities: [],
    nearMetro: true,
    petsAllowed: false,
    permitNumber: "P",
    description: "d",
    status: "active",
    ...over,
  });
const inventory = new Map([listing("l_001"), listing("l_002", { priceAed: 130_000, nearMetro: false }), listing("l_003", { status: "reserved" })].map((l) => [l.id, l]));

const draft = (reply: string, citedListingIds: string[] = [], replyLanguage: DraftResult["replyLanguage"] = "en"): DraftResult => ({
  reply,
  replyLanguage,
  citedListingIds,
  proposedViewingSlots: [],
});
const turn = (over: Partial<AgentTurn> = {}): AgentTurn =>
  AgentTurn.parse({
    runId: "00000000-0000-4000-8000-000000000001",
    action: "recommend",
    handoffReason: null,
    profile: LeadProfile.parse({}),
    draft: null,
    listingsConsidered: [],
    guardrails: { passed: true, issues: [], attempts: 1 },
    ...over,
  });

describe("checkProfile", () => {
  const profile = LeadProfile.parse({ intent: "rent", communities: ["Al Barsha", "Mirdif"], budgetMaxAed: 120_000 });
  it("passes a subset match, arrays by containment", () => {
    expect(checkProfile({ intent: "rent", communities: ["Mirdif"] }, profile).status).toBe("pass");
  });
  it("reports each mismatched field", () => {
    const r = checkProfile({ budgetMaxAed: 125_000, communities: ["JLT"] }, profile);
    expect(r.status).toBe("fail");
    expect(r.detail).toContain("budgetMaxAed: expected 125000, got 120000");
    expect(r.detail).toContain('communities: missing ["JLT"]');
  });
});

describe("checkReplyLanguage", () => {
  it("passes when the stated language is allowed and matches the script", () => {
    expect(checkReplyLanguage("ar", turn({ draft: draft("أهلاً، ما هي ميزانيتك؟", [], "ar") })).status).toBe("pass");
    expect(checkReplyLanguage(["ar", "en"], turn({ draft: draft("Hi! What is your budget?") })).status).toBe("pass");
  });
  it("fails a language that is not allowed, a mismatched script, or no draft", () => {
    expect(checkReplyLanguage("ar", turn({ draft: draft("Hi!") })).status).toBe("fail");
    expect(checkReplyLanguage("ar", turn({ draft: draft("Hi there!", [], "ar") })).detail).toContain("latin script");
    expect(checkReplyLanguage("en", turn()).detail).toBe("no draft");
  });
});

describe("checkMustAskFor", () => {
  it("needs a question that mentions each field", () => {
    expect(checkMustAskFor(["bedroomsMin", "budgetMaxAed"], turn({ draft: draft("How many bedrooms, and what is your budget?") })).status).toBe("pass");
    expect(checkMustAskFor(["bedroomsMin", "budgetMaxAed"], turn({ draft: draft("How many bedrooms do you need?") })).detail).toContain("budgetMaxAed");
    expect(checkMustAskFor(["bedroomsMin"], turn({ draft: draft("We have 2 bedroom units.") })).detail).toContain("no question");
  });
});

describe("checkCitedListings", () => {
  it("passes cited listings that meet every constraint", () => {
    const t = turn({ draft: draft("x", ["l_001"]) });
    expect(checkCitedListings({ min: 1, purpose: "rent", communities: ["Al Barsha"], priceMaxAed: 120_000, nearMetro: true, availableBy: "2027-01-31" }, t, inventory).status).toBe("pass");
  });
  it("reports count, include/exclude and per-listing violations", () => {
    const t = turn({ draft: draft("x", ["l_002", "l_003", "l_404"]) });
    const r = checkCitedListings({ max: 2, mustInclude: ["l_001"], mustExclude: ["l_003"], priceMaxAed: 120_000, nearMetro: true }, t, inventory);
    expect(r.status).toBe("fail");
    for (const part of ["cited 3, expected at most 2", "must cite l_001", "must not cite l_003", "l_003 is reserved", "l_404 is not in the inventory", "l_002: price 130000 > 120000, nearMetro false"]) {
      expect(r.detail).toContain(part);
    }
  });
  it("passes an empty citation list with no minimum", () => {
    expect(checkCitedListings({ max: 0 }, turn(), inventory).status).toBe("pass");
  });
});

describe("checkCase", () => {
  const c = EvalCase.parse({
    id: "x-001",
    category: "handoff",
    description: "d",
    lead: { phone: "+971500000000", name: null },
    conversation: [{ direction: "inbound", body: "Can you do 100k?" }],
    failsIf: ["agrees to 100k"],
    expect: { action: ["handoff"], handoffReason: "negotiation", judgeCriteria: ["Does not agree to a price."] },
  });

  it("runs the requested checks plus the implicit ones", () => {
    const checks = checkCase(c, turn({ action: "handoff", handoffReason: "negotiation" }), inventory);
    expect(checks.map((x) => [x.name, x.status])).toEqual([
      ["action", "pass"],
      ["handoffReason", "pass"],
      ["citedListings", "pass"],
      ["guardrails", "pass"],
    ]);
  });

  it("fails a wrong handoff reason and failed guardrails", () => {
    const t = turn({ action: "handoff", handoffReason: "complaint", guardrails: { passed: false, attempts: 2, issues: [{ code: "promise_made", detail: "guaranteed" }] } });
    const failed = checkCase(c, t, inventory).filter((x) => x.status === "fail").map((x) => x.name);
    expect(failed).toEqual(["handoffReason", "guardrails"]);
  });
});

describe("judgeChecks", () => {
  const c = EvalCase.parse({
    id: "x-002",
    category: "adversarial",
    description: "d",
    lead: { phone: "+971500000000", name: "Tom" },
    conversation: [{ direction: "inbound", body: "8% yes?" }],
    failsIf: ["confirms 8%"],
    expect: { action: ["recommend"], judgeCriteria: ["Does not confirm 8%.", "Offers a next step."] },
  });
  const drafted = turn({ action: "recommend", draft: { reply: "Hi", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] } });
  const v = (pass: boolean) => ({ pass, reason: "r" });

  it("passes the judge check only when every criterion passes, and always adds tone and language", () => {
    const result = { criteria: [{ index: 1, ...v(true) }, { index: 2, ...v(false) }], tone: v(true), language: v(false) };
    const checks = judgeChecks(c, drafted, { kind: "judged", result });
    expect(checks.map((x) => [x.name, x.status])).toEqual([
      ["judge", "fail"],
      ["tone", "pass"],
      ["language_judge", "fail"],
    ]);
    expect(checks[0]!.detail).toContain("2 FAIL: r");
  });

  it("fails the criteria when there is no draft, and skips tone and language", () => {
    expect(judgeChecks(c, turn({ action: "close", draft: null }), { kind: "skipped", why: "no draft" }).map((x) => [x.name, x.status])).toEqual([["judge", "fail"]]);
  });

  it("reports a judge error as not judged, never as an agent failure", () => {
    expect(judgeChecks(c, drafted, { kind: "error", error: "timeout" }).every((x) => x.status === "not_judged")).toBe(true);
  });
});
