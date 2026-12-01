import { describe, expect, it } from "vitest";
import { extract } from "./extract.js";
import { createLoggedClient } from "./llm/logging.js";
import { EXTRACT_PROMPT_VERSION } from "./prompts/extract.js";
import { fakeClient } from "./testing/fake-client.js";
import { TEST_RUN_ID, TEST_TODAY, emptyProfile, extractorOutput, inbound, testConfig } from "./testing/fixtures.js";

const baseInput = {
  runId: TEST_RUN_ID,
  conversationId: null,
  today: TEST_TODAY,
  communities: ["Arabian Ranches", "Jumeirah Village Circle"],
  profile: emptyProfile,
  messages: [inbound("Hi, interested in renting in JVC")],
};

const good = extractorOutput({ intent: "rent", communities: ["Jumeirah Village Circle"] });

describe("extract", () => {
  it("calls the fast tier with structured output and the prompt inputs", async () => {
    const client = fakeClient([JSON.stringify(good)]);
    const r = await extract(createLoggedClient(client), testConfig, baseInput);
    expect(r.ok).toBe(true);
    const req = client.requests[0]!;
    expect(req.model).toBe("claude-haiku-5-5");
    expect(req.output_config?.format?.type).toBe("json_schema");
    expect(String(req.system)).toContain(`Today is ${TEST_TODAY}`);
    expect(String(req.system)).toContain("Jumeirah Village Circle");
    expect(JSON.stringify(req.messages)).toContain("[lead] Hi, interested in renting in JVC");
  });

  it("merges the patch and recomputes missingFields from the merged profile", async () => {
    const r = await extract(createLoggedClient(fakeClient([JSON.stringify(good)])), testConfig, baseInput);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.profile).toMatchObject({ intent: "rent", communities: ["Jumeirah Village Circle"], language: "en" });
    expect(r.value.result.missingFields).toEqual(["bedroomsMin", "budgetMaxAed", "moveIn"]);
    expect(r.value.result.profilePatch).toEqual({ language: "en", intent: "rent", communities: ["Jumeirah Village Circle"] });
    expect(r.value.result).toMatchObject({ action: "ask", handoffReason: null, search: null });
    expect(r.value.hints).toEqual({ budgetIsApproximate: false, completionStatus: "any", nearMetro: false, softQuery: "" });
    expect(r.logs).toHaveLength(1);
    expect(r.logs[0]).toMatchObject({ step: "extract", promptVersion: EXTRACT_PROMPT_VERSION, outcome: "ok", meta: { attempt: 1 } });
  });

  it("retries once after an invalid reply and keeps both logs", async () => {
    const r = await extract(createLoggedClient(fakeClient(['{"action":"dance"}', JSON.stringify(good)])), testConfig, baseInput);
    expect(r.ok).toBe(true);
    expect(r.logs.map((l) => l.outcome)).toEqual(["error", "ok"]);
    expect(r.logs[0]?.meta["parseError"]).toBeDefined();
  });

  it("retries once after an API error", async () => {
    const r = await extract(createLoggedClient(fakeClient([new Error("overloaded"), JSON.stringify(good)])), testConfig, baseInput);
    expect(r.ok).toBe(true);
    expect(r.logs.map((l) => l.outcome)).toEqual(["error", "ok"]);
  });

  it("fails after two bad replies, including a truncated one", async () => {
    const r = await extract(
      createLoggedClient(fakeClient(["not json", { text: JSON.stringify(good), stopReason: "max_tokens" }])),
      testConfig,
      baseInput,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/max_tokens/);
    expect(r.logs.map((l) => l.outcome)).toEqual(["error", "error"]);
  });

  it("keeps what the profile already knew when the model reports nothing new", async () => {
    const known = { ...emptyProfile, intent: "rent" as const, budgetMaxAed: 90_000 };
    const r = await extract(createLoggedClient(fakeClient([JSON.stringify(extractorOutput())])), testConfig, { ...baseInput, profile: known });
    if (!r.ok) throw new Error(r.error);
    expect(r.value.profile).toMatchObject({ intent: "rent", budgetMaxAed: 90_000 });
  });

  it("builds the search from the merged profile for recommend", async () => {
    const reply = extractorOutput({ action: "recommend", intent: "rent", communities: ["Arabian Ranches"], bedroomsMin: 3, bedroomsMax: 3, budgetMaxAed: 240_000, moveIn: "2027-02-28", petsAllowed: "yes" });
    const r = await extract(createLoggedClient(fakeClient([JSON.stringify(reply)])), testConfig, baseInput);
    if (!r.ok) throw new Error(r.error);
    expect(r.value.result.search).toMatchObject({
      purpose: "rent",
      communities: ["Arabian Ranches"],
      bedroomsMin: 3,
      priceMaxAed: 240_000,
      petsAllowed: true,
      availableBy: "2027-02-28",
      moveInDate: "2027-02-28",
    });
  });

  it("sends only the last 8 messages", async () => {
    const client = fakeClient([JSON.stringify(good)]);
    const messages = Array.from({ length: 12 }, (_, i) => inbound(`message ${i}`));
    await extract(createLoggedClient(client), testConfig, { ...baseInput, messages });
    const sent = JSON.stringify(client.requests[0]?.messages);
    expect(sent).not.toContain("message 3\\n");
    expect(sent).toContain("message 4");
    expect(sent).toContain("message 11");
  });
});
