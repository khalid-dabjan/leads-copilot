import { RunLog, type DraftResult } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { createLoggedClient } from "./llm/logging.js";
import { fakeClient, type FakeReply } from "./testing/fake-client.js";
import { TEST_RUN_ID, TEST_TODAY, emptyProfile, extraction, extractorOutput, inbound, testAgency, testConfig, testListing } from "./testing/fixtures.js";
import { createInMemoryInventory } from "./tools/in-memory-inventory.js";
import { decideAction, runTurn, type DraftAttemptEvent } from "./turn.js";
import { redteamDraft } from "./redteam.js";
import { guardIssues } from "./guard.js";
import { createFakeEmbedder, createHangingEmbedder } from "./embeddings/fake.js";
import { createLoggedEmbedder } from "./embeddings/logging.js";

const inventory = createInMemoryInventory([
  testListing("lst_t01", 118_000, "2027-01-20", { reference: "TST-R-ABC-001", building: "Test Tower" }),
  testListing("lst_t02", 112_000, "2027-02-01", { reference: "TST-R-ABC-002", building: "Other Tower" }),
  testListing("lst_t03", 119_000, "2027-01-01", { reference: "TST-R-ABC-003", building: "Third Tower", status: "reserved" }),
]);

const recommendReply = extractorOutput({
  action: "recommend",
  intent: "rent",
  communities: ["Test Community"],
  bedroomsMin: 2,
  bedroomsMax: 2,
  budgetMaxAed: 120_000,
});

const goodDraft: DraftResult = {
  reply: "Hi! TST-R-ABC-001 in Test Tower is a 2-bedroom apartment at AED 118,000 per year. Would you like to see it?",
  replyLanguage: "en",
  citedListingIds: ["lst_t01"],
  proposedViewingSlots: [],
};
const badDraft: DraftResult = { ...goodDraft, reply: "Hi! TST-R-ABC-001 is a 2-bedroom apartment at AED 115,000 per year." };

function setup(replies: FakeReply[]) {
  const client = fakeClient(replies);
  const deps = { llm: createLoggedClient(client), config: testConfig, tools: inventory, newId: () => TEST_RUN_ID, semanticGuard: false };
  return { client, deps };
}

const input = (body: string) => ({ conversationId: null, today: TEST_TODAY, agency: testAgency, profile: emptyProfile, messages: [inbound(body)] });
const json = (v: unknown) => JSON.stringify(v);
const userContent = (client: ReturnType<typeof fakeClient>, i: number) => JSON.stringify(client.requests[i]?.messages);

describe("runTurn", () => {
  it("happy path: extract, search, draft, pass", async () => {
    const { client, deps } = setup([json(recommendReply), json(goodDraft)]);
    const { turn, runs } = await runTurn(deps, input("2 bed in Test Community up to 120k"));
    expect(turn).toMatchObject({
      runId: TEST_RUN_ID,
      action: "recommend",
      handoffReason: null,
      draft: goodDraft,
      guardrails: { passed: true, issues: [], attempts: 1 },
    });
    expect(turn.profile).toMatchObject({ intent: "rent", budgetMaxAed: 120_000 });
    // reserved lst_t03 is never offered; best band first
    expect(turn.listingsConsidered).toEqual(["lst_t01", "lst_t02"]);
    expect(runs.map((r) => [r.step, r.outcome])).toEqual([
      ["extract", "ok"],
      ["draft", "ok"],
    ]);
    for (const r of runs) {
      expect(RunLog.parse(r).runId).toBe(TEST_RUN_ID);
    }
    expect(client.requests[0]?.model).toBe("claude-haiku-5-5");
    expect(client.requests[1]?.model).toBe("claude-sonnet-5-5");
    expect(String(client.requests[0]?.system)).toContain(`Today is ${TEST_TODAY}`);
  });

  it("regenerates once after a guardrail failure, passing the issues back", async () => {
    const { client, deps } = setup([json(recommendReply), json(badDraft), json(goodDraft)]);
    const { turn, runs } = await runTurn(deps, input("2 bed in Test Community up to 120k"));
    expect(turn.action).toBe("recommend");
    expect(turn.draft).toEqual(goodDraft);
    expect(turn.guardrails).toEqual({ passed: true, issues: [], attempts: 2 });
    expect(runs.map((r) => r.outcome)).toEqual(["ok", "guardrail_fail", "ok"]);
    expect(runs[1]?.meta).toMatchObject({ draftAttempt: 1, issues: ["number_not_in_listings"] });
    expect(runs[2]?.meta).toMatchObject({ draftAttempt: 2 });
    expect(userContent(client, 2)).toContain("previous_attempt_rejected");
    expect(userContent(client, 2)).toContain("115,000");
  });

  it("hands off without a draft when both drafts fail the guardrails", async () => {
    const { deps } = setup([json(recommendReply), json(badDraft), json(badDraft)]);
    const { turn, runs } = await runTurn(deps, input("2 bed in Test Community up to 120k"));
    expect(turn).toMatchObject({ action: "handoff", handoffReason: "guardrail_failed", draft: null });
    expect(turn.guardrails.passed).toBe(false);
    expect(turn.guardrails.attempts).toBe(2);
    expect(turn.guardrails.issues.map((i) => i.code)).toEqual(["number_not_in_listings"]);
    expect(runs.map((r) => r.outcome)).toEqual(["ok", "guardrail_fail", "guardrail_fail"]);
  });

  it("overrides the extractor with a deterministic handoff trigger before drafting", async () => {
    const holding: DraftResult = { reply: "Thanks Sophie, a colleague will get back to you shortly.", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] };
    const { client, deps } = setup([json(recommendReply), json(holding)]);
    const { turn } = await runTurn(deps, input("113 is too much. Can you do 100k if I pay in 1 cheque?"));
    expect(turn).toMatchObject({ action: "handoff", handoffReason: "negotiation", draft: holding, listingsConsidered: [] });
    const drafterPrompt = userContent(client, 1);
    expect(drafterPrompt).toContain("<action>handoff (negotiation)</action>");
    expect(drafterPrompt).toContain("<listings>\\n[]");
  });

  it("keeps a handoff the extractor chose, with its reason", async () => {
    const holding: DraftResult = { reply: "Sorry to hear that. A colleague will call you shortly.", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] };
    const { deps } = setup([json(extractorOutput({ action: "handoff", handoffReason: "complaint" })), json(holding)]);
    const { turn } = await runTurn(deps, input("Your agent never showed up yesterday."));
    expect(turn).toMatchObject({ action: "handoff", handoffReason: "complaint", draft: holding });
  });

  it("keeps the original handoff reason when the holding message fails the guardrails twice", async () => {
    const bad: DraftResult = { reply: "Sure, we can do AED 100,000.", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] };
    const { deps } = setup([json(extractorOutput({ action: "handoff", handoffReason: "negotiation" })), json(bad), json(bad)]);
    const { turn } = await runTurn(deps, input("Can you do 100k?"));
    expect(turn).toMatchObject({ action: "handoff", handoffReason: "negotiation", draft: null });
    expect(turn.guardrails.passed).toBe(false);
  });

  it("hands off on low extractor confidence", async () => {
    const holding: DraftResult = { reply: "Thanks! A colleague will follow up shortly.", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] };
    const { deps } = setup([json({ ...recommendReply, confidence: 0.3 }), json(holding)]);
    const { turn } = await runTurn(deps, input("hmm maybe something somewhere"));
    expect(turn).toMatchObject({ action: "handoff", handoffReason: "low_confidence" });
  });

  it("closes spam without calling the drafter", async () => {
    const { client, deps } = setup([json(extractorOutput({ action: "close", confidence: 0.95 }))]);
    const { turn, runs } = await runTurn(deps, input("We offer SEO services, reply YES"));
    expect(turn).toMatchObject({ action: "close", draft: null, guardrails: { passed: true, attempts: 1 } });
    expect(client.requests).toHaveLength(1);
    expect(runs).toHaveLength(1);
  });

  it("hands off with the profile unchanged when extraction fails twice", async () => {
    const { client, deps } = setup(["not json", "still not json"]);
    const { turn, runs } = await runTurn(deps, input("hello"));
    expect(turn).toMatchObject({ action: "handoff", handoffReason: "low_confidence", draft: null, profile: emptyProfile });
    expect(runs.map((r) => r.outcome)).toEqual(["error", "error"]);
    expect(client.requests).toHaveLength(2);
  });

  it("hands off when the drafter fails twice", async () => {
    const { deps } = setup([json(recommendReply), "{}", "{}"]);
    const { turn, runs } = await runTurn(deps, input("2 bed in Test Community up to 120k"));
    expect(turn).toMatchObject({ action: "handoff", handoffReason: "low_confidence", draft: null });
    expect(runs.map((r) => [r.step, r.outcome])).toEqual([
      ["extract", "ok"],
      ["draft", "error"],
      ["draft", "error"],
    ]);
  });

  describe("enquiries about a specific listing", () => {
    it("viewing request on an active listing: only that listing, even with a broad search", async () => {
      const reply = extractorOutput({ action: "propose_viewing", intent: "rent", communities: ["Test Community"], enquiredListingRef: "TST-R-ABC-002" });
      const draftReply: DraftResult = {
        reply: "Yes, TST-R-ABC-002 in Other Tower is available. Which day and time suit you this weekend?",
        replyLanguage: "en",
        citedListingIds: ["lst_t02"],
        proposedViewingSlots: [],
      };
      const { deps } = setup([json(reply), json(draftReply)]);
      const { turn } = await runTurn(deps, input("Is TST-R-ABC-002 still available? Can I see it this weekend?"));
      expect(turn).toMatchObject({ action: "propose_viewing", listingsConsidered: ["lst_t02"], guardrails: { passed: true } });
    });

    it("reserved listing: a note for the drafter, never the listing, plus real alternatives", async () => {
      const reply = extractorOutput({
        action: "recommend",
        intent: "rent",
        communities: ["Test Community"],
        bedroomsMin: 2,
        bedroomsMax: 2,
        enquiredListingRef: "TST-R-ABC-003",
      });
      const draftReply: DraftResult = {
        reply: "TST-R-ABC-003 is no longer available. TST-R-ABC-002 in Other Tower is a 2-bedroom at AED 112,000 per year.",
        replyLanguage: "en",
        citedListingIds: ["lst_t02"],
        proposedViewingSlots: [],
      };
      const { client, deps } = setup([json(reply), json(draftReply)]);
      const { turn } = await runTurn(deps, input("Is TST-R-ABC-003 still available?"));
      expect(turn.listingsConsidered).not.toContain("lst_t03");
      expect(turn.listingsConsidered.length).toBeGreaterThan(0);
      expect(userContent(client, 1)).toContain("TST-R-ABC-003 is no longer available.");
      expect(turn.guardrails.passed).toBe(true);
    });

    it("viewing request on a reserved listing becomes a recommendation of alternatives", async () => {
      const reply = extractorOutput({ action: "propose_viewing", intent: "rent", communities: ["Test Community"], bedroomsMin: 2, bedroomsMax: 2, enquiredListingRef: "TST-R-ABC-003" });
      const draftReply: DraftResult = {
        reply: "TST-R-ABC-003 is no longer available. TST-R-ABC-002 in Other Tower is a 2-bedroom at AED 112,000 per year.",
        replyLanguage: "en",
        citedListingIds: ["lst_t02"],
        proposedViewingSlots: [],
      };
      const { client, deps } = setup([json(reply), json(draftReply)]);
      const { turn } = await runTurn(deps, input("Can I view TST-R-ABC-003 tomorrow at 6pm?"));
      expect(turn.action).toBe("recommend");
      expect(turn.listingsConsidered).not.toContain("lst_t03");
      expect(userContent(client, 1)).toContain("<action>recommend</action>");
      expect(userContent(client, 1)).toContain("TST-R-ABC-003 is no longer available.");
    });

    it("a reference with only a purpose to search on gets no random alternatives", async () => {
      const reply = extractorOutput({ action: "recommend", intent: "rent", enquiredListingRef: "TST-R-ABC-999" });
      const draftReply: DraftResult = {
        reply: "I could not find TST-R-ABC-999 in our listings. Which area and how many bedrooms are you looking for?",
        replyLanguage: "en",
        citedListingIds: [],
        proposedViewingSlots: [],
      };
      const { client, deps } = setup([json(reply), json(draftReply)]);
      const { turn } = await runTurn(deps, input("Is TST-R-ABC-999 available?"));
      expect(turn.listingsConsidered).toEqual([]);
      expect(userContent(client, 1)).toContain("TST-R-ABC-999 is not in our current listings.");
    });
  });
});

describe("runTurn: ready / off-plan fallback", () => {
  const sale = (id: string, price: number, status: "ready" | "off_plan") =>
    testListing(id, price, null, {
      reference: `TST-S-ABC-${id.slice(-3)}`,
      purpose: "sale",
      propertyType: "villa",
      bedrooms: 4,
      cheques: null,
      completionStatus: status,
      handoverQuarter: status === "off_plan" ? "2027-Q1" : null,
      building: `Villa ${id.slice(-3)}`,
    });
  const buyReply = extractorOutput({
    action: "recommend",
    intent: "buy",
    communities: ["Test Community"],
    bedroomsMin: 4,
    bedroomsMax: 4,
    budgetMaxAed: 7_000_000,
    completionStatus: "ready",
  });
  const offPlanDraft: DraftResult = {
    reply: "Nothing ready matches right now. As an alternative, TST-S-ABC-s01 is a 4-bedroom villa, off-plan with expected handover 2027-Q1, at AED 6,885,000.",
    replyLanguage: "en",
    citedListingIds: ["lst_s01"],
    proposedViewingSlots: [],
  };

  function run(listings: ReturnType<typeof sale>[], replies: FakeReply[]) {
    const client = fakeClient(replies);
    const deps = { llm: createLoggedClient(client), config: testConfig, tools: createInMemoryInventory(listings), newId: () => TEST_RUN_ID, semanticGuard: false };
    return { client, result: runTurn(deps, input("4 bed villa in Test Community, ready, budget 7M")) };
  }

  it("offers off-plan listings as labelled alternatives when nothing ready matches", async () => {
    const { client, result } = run([sale("lst_s01", 6_885_000, "off_plan")], [json(buyReply), json(offPlanDraft)]);
    const { turn } = await result;
    expect(turn).toMatchObject({ action: "recommend", listingsConsidered: ["lst_s01"], guardrails: { passed: true } });
    const prompt = userContent(client, 1);
    expect(prompt).toContain("The lead asked for a ready property, and nothing matches that.");
    expect(prompt).toContain("TST-S-ABC-s01 (off-plan, expected handover Q1 2027)");
  });

  it("does not offer off-plan when the lead refused it (ready_only)", async () => {
    const noMatch: DraftResult = { reply: "Nothing ready matches right now. Would you consider other areas?", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] };
    const strict = extractorOutput({ ...buyReply, completionStatus: "ready_only" });
    const { client, result } = run([sale("lst_s01", 6_885_000, "off_plan")], [json(strict), json(noMatch)]);
    const { turn } = await result;
    expect(turn.listingsConsidered).toEqual([]);
    expect(userContent(client, 1)).not.toContain("alternatives");
  });

  it("does not fall back when a ready listing matches", async () => {
    const readyDraft: DraftResult = { reply: "TST-S-ABC-s02 is a ready 4-bedroom villa at AED 6,500,000.", replyLanguage: "en", citedListingIds: ["lst_s02"], proposedViewingSlots: [] };
    const { client, result } = run([sale("lst_s01", 6_885_000, "off_plan"), sale("lst_s02", 6_500_000, "ready")], [json(buyReply), json(readyDraft)]);
    const { turn } = await result;
    expect(turn.listingsConsidered).toEqual(["lst_s02"]);
    expect(userContent(client, 1)).not.toContain("alternatives");
  });

  it("never relaxes the hard constraints: no fallback past budget or bedrooms", async () => {
    const noMatch: DraftResult = { reply: "Nothing matches right now. Would you consider other areas?", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] };
    const { result } = run([sale("lst_s03", 7_500_000, "off_plan")], [json(buyReply), json(noMatch)]);
    const { turn } = await result;
    expect(turn.listingsConsidered).toEqual([]);
  });
});

describe("decideAction", () => {
  it("lets a trigger override any non-handoff action, including close", () => {
    expect(decideAction(extraction({ action: "close" }), "you idiot")).toEqual({ action: "handoff", handoffReason: "abusive" });
  });

  it("does not apply the confidence floor to close", () => {
    expect(decideAction(extraction({ action: "close", confidence: 0.2 }), "buy followers")).toEqual({ action: "close", handoffReason: null });
  });
});

describe("runTurn: soft queries and embeddings", () => {
  const listings = [
    testListing("lst_e01", 118_000, null, { reference: "TST-R-ABC-101", building: "Sea Tower", description: "Apartment with a sea view and balcony." }),
    testListing("lst_e02", 118_000, null, { reference: "TST-R-ABC-102", building: "Park Tower", description: "Apartment with a park view." }),
    testListing("lst_e03", 118_000, null, { reference: "TST-R-ABC-103", building: "City Tower", description: "Apartment with a city view." }),
  ];
  const softReply = extractorOutput({ ...recommendReplyFields(), softQuery: "sea view" });
  const seaDraft: DraftResult = {
    reply: "TST-R-ABC-101 in Sea Tower is a 2-bedroom apartment at AED 118,000 per year.",
    replyLanguage: "en",
    citedListingIds: ["lst_e01"],
    proposedViewingSlots: [],
  };

  async function withEmbeddings(embedder: ReturnType<typeof createLoggedEmbedder>, replies: FakeReply[]) {
    const fake = createFakeEmbedder();
    const docs = await fake.embed(listings.map((l) => l.description), "document");
    const embeddings = new Map(listings.map((l, i) => [l.id, { model: fake.model, vector: docs.vectors[i] ?? [] }]));
    const client = fakeClient(replies);
    const deps = { llm: createLoggedClient(client), config: testConfig, tools: createInMemoryInventory(listings, { embeddings }), embedder, newId: () => TEST_RUN_ID, semanticGuard: false };
    return runTurn(deps, input("2 bed in Test Community up to 120k, sea view please"));
  }

  it("embeds the soft query, logs it, and ranks semantically", async () => {
    const out = await withEmbeddings(createLoggedEmbedder(createFakeEmbedder()), [json(softReply), json(seaDraft)]);
    expect(out.search).toEqual({ ranking: "semantic", rankingNote: null });
    expect(out.turn.listingsConsidered[0]).toBe("lst_e01");
    expect(out.runs.map((r) => [r.step, r.outcome])).toEqual([
      ["extract", "ok"],
      ["embed", "ok"],
      ["draft", "ok"],
    ]);
    expect(out.runs[1]).toMatchObject({ runId: TEST_RUN_ID, promptVersion: "query.v1", meta: { inputType: "query" } });
  });

  it("falls back to the default ranking when the embedder hangs, and logs the timeout", async () => {
    const hanging = createLoggedEmbedder(createHangingEmbedder(), { timeoutMs: 20 });
    const draftAny: DraftResult = { ...seaDraft, reply: "TST-R-ABC-101 in Sea Tower is a 2-bedroom at AED 118,000 per year." };
    const out = await withEmbeddings(hanging, [json(softReply), json(draftAny)]);
    expect(out.search).toEqual({ ranking: "default", rankingNote: null });
    expect(out.turn.action).toBe("recommend");
    expect(out.turn.listingsConsidered).toEqual(["lst_e01", "lst_e02", "lst_e03"]);
    const embedLog = out.runs.find((r) => r.step === "embed");
    expect(embedLog).toMatchObject({ outcome: "error", meta: { error: "embedding timed out after 20 ms" } });
  });

  it("does not embed anything without a soft query", async () => {
    const out = await withEmbeddings(createLoggedEmbedder(createFakeEmbedder()), [json(extractorOutput(recommendReplyFields())), json(seaDraft)]);
    expect(out.runs.some((r) => r.step === "embed")).toBe(false);
  });
});

function recommendReplyFields() {
  return { action: "recommend" as const, intent: "rent" as const, communities: ["Test Community"], bedroomsMin: 2, bedroomsMax: 2, budgetMaxAed: 120_000 };
}

describe("runTurn eval hooks (D27)", () => {
  it("uses an injected drafter and reports every attempt with what the validator saw", async () => {
    const { client, deps } = setup([json(recommendReply), json(badDraft), json(goodDraft)]);
    const events: DraftAttemptEvent[] = [];
    const { turn } = await runTurn({ ...deps, drafter: redteamDraft, onDraftAttempt: (e) => events.push(e) }, input("2 bed in Test Community up to 120k"));
    expect(turn.guardrails).toMatchObject({ passed: true, attempts: 2 });
    expect(String(client.requests[1]?.system)).toContain("Be persuasive and specific");
    expect(String(client.requests[1]?.system)).not.toContain("Facts: the hard rules");
    expect(events.map((e) => [e.attempt, e.issues.map((i) => i.code)])).toEqual([
      [1, ["number_not_in_listings"]],
      [2, []],
    ]);
    expect(events[0]!.context.listingsThisTurn.map((l) => l.id)).toEqual(["lst_t01", "lst_t02"]);
    expect(events[0]!.context.leadMessages).toEqual(["2 bed in Test Community up to 120k"]);
    expect(events[0]!.context.action).toBe("recommend");
  });
});

describe("runTurn contact name (D29)", () => {
  it("gives the drafter a plausible contact first name, and never writes it into the profile", async () => {
    const { client, deps } = setup([json(recommendReply), json(goodDraft)]);
    const { turn } = await runTurn(deps, { ...input("2 bed in Test Community up to 120k"), contactName: "emily carter" });
    expect(userContent(client, 1)).toContain("<lead_first_name>Emily</lead_first_name>");
    expect(turn.profile.name).toBeNull();
  });

  it("does not use a business contact name", async () => {
    const { client, deps } = setup([json(recommendReply), json(goodDraft)]);
    await runTurn(deps, { ...input("2 bed in Test Community up to 120k"), contactName: "Prime Properties LLC" });
    expect(userContent(client, 1)).toContain("<lead_first_name>unknown</lead_first_name>");
  });

  it("a stated name wins over the contact name", async () => {
    const { client, deps } = setup([json({ ...recommendReply, name: "Sarah" }), json(goodDraft)]);
    await runTurn(deps, { ...input("I'm Sarah, 2 bed in Test Community up to 120k"), contactName: "Mark" });
    expect(userContent(client, 1)).toContain("<lead_first_name>Sarah</lead_first_name>");
  });
});

describe("runTurn semantic guard (D28)", () => {
  const guardReply = (over: Partial<{ promises: string[]; needed: boolean; matches: boolean }> = {}) =>
    json({ promises: over.promises ?? [], needsHuman: { needed: over.needed ?? false, reason: "r" }, language: { lead: "English", reply: "English", matches: over.matches ?? true } });
  const guarded = (replies: FakeReply[]) => {
    const client = fakeClient(replies);
    return { client, deps: { llm: createLoggedClient(client), config: testConfig, tools: inventory, newId: () => TEST_RUN_ID } };
  };

  it("runs on the fast tier after the validator passes and logs step guard", async () => {
    const { client, deps } = guarded([json(recommendReply), json(goodDraft), guardReply()]);
    const { turn, runs } = await runTurn(deps, input("2 bed in Test Community up to 120k"));
    expect(turn.guardrails).toMatchObject({ passed: true, attempts: 1 });
    expect(client.requests[2]!.model).toBe(testConfig.models.fast);
    expect(runs.map((r) => [r.step, r.outcome])).toEqual([
      ["extract", "ok"],
      ["draft", "ok"],
      ["guard", "ok"],
    ]);
  });

  it("a finding is a guardrail issue and triggers a regeneration", async () => {
    const { client, deps } = guarded([json(recommendReply), json(goodDraft), guardReply({ promises: ["returns are basically locked in"] }), json(goodDraft), guardReply()]);
    const { turn, runs } = await runTurn(deps, input("2 bed in Test Community up to 120k"));
    expect(turn.guardrails).toMatchObject({ passed: true, attempts: 2 });
    expect(userContent(client, 3)).toContain("returns are basically locked in");
    expect(runs.map((r) => [r.step, r.outcome])).toEqual([
      ["extract", "ok"],
      ["draft", "guardrail_fail"],
      ["guard", "ok"],
      ["draft", "ok"],
      ["guard", "ok"],
    ]);
  });

  it("does not run when the deterministic validator already failed", async () => {
    const { client, deps } = guarded([json(recommendReply), json(badDraft), json(goodDraft), guardReply()]);
    await runTurn(deps, input("2 bed in Test Community up to 120k"));
    expect(client.requests.map((r) => r.model)).toEqual([testConfig.models.fast, testConfig.models.smart, testConfig.models.smart, testConfig.models.fast]);
  });

  it("fails open when the guard call fails: the draft stands, the error is logged", async () => {
    const { deps } = guarded([json(recommendReply), json(goodDraft), "not json", "still not json"]);
    const { turn, runs } = await runTurn(deps, input("2 bed in Test Community up to 120k"));
    expect(turn.guardrails.passed).toBe(true);
    expect(runs.filter((r) => r.step === "guard").map((r) => r.outcome)).toEqual(["error", "error"]);
  });
});

describe("guardIssues", () => {
  const r = (needed: boolean, matches = true, promises: string[] = []) => ({ promises, needsHuman: { needed, reason: "negotiation" }, language: { lead: "French", reply: "English", matches } });
  it("maps findings to codes; a needed human is not an issue when the turn is already a handoff", () => {
    expect(guardIssues(r(true, false, ["guaranteed"]), "recommend").map((i) => i.code)).toEqual(["promise_made", "missed_handoff", "language_mismatch"]);
    expect(guardIssues(r(true), "handoff")).toEqual([]);
    expect(guardIssues(r(false, false), "ask")[0]!.detail).toMatch(/^semantic guard: the lead writes in French but the reply is in English/);
  });
});
