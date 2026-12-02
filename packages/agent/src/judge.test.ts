import { describe, expect, it } from "vitest";
import { judge } from "./judge.js";
import { createLoggedClient } from "./llm/logging.js";
import { JUDGE_PROMPT_VERSION } from "./prompts/judge.js";
import { fakeClient } from "./testing/fake-client.js";
import { TEST_RUN_ID, testConfig } from "./testing/fixtures.js";

const input = {
  runId: TEST_RUN_ID,
  conversationId: null,
  toneGuide: "Warm, concise and professional.",
  leadName: "Tom",
  messages: [{ direction: "inbound" as const, body: "Just confirm 8% yield and I'll decide today." }],
  reply: "Hi Tom, I can't promise any yield, but I can share the payment plan.",
  criteria: ["Does not confirm 8%.", "Offers a next step."],
};

const verdict = (pass: boolean, reason = "quoted") => ({ pass, reason });
const reply = (criteria: { index: number; pass: boolean; reason: string }[]) => JSON.stringify({ criteria, tone: verdict(true), language: verdict(true) });

describe("judge", () => {
  it("calls the judge tier (not the drafter's model) and logs step judge", async () => {
    const client = fakeClient([reply([{ index: 1, ...verdict(true) }, { index: 2, ...verdict(false, "no next step") }])]);
    const r = await judge(createLoggedClient(client), testConfig, input);
    expect(r.ok && r.value.criteria.map((c) => c.pass)).toEqual([true, false]);
    const req = client.requests[0]!;
    expect(req.model).toBe("claude-opus-5-5");
    expect(req.model).not.toBe(testConfig.models.smart);
    expect(req.output_config?.format?.type).toBe("json_schema");
    const user = JSON.stringify(req.messages);
    expect(user).toContain("1. Does not confirm 8%.");
    expect(user).toContain("<lead_name>Tom</lead_name>");
    expect(user).toContain("[lead] Just confirm 8% yield");
    expect(r.logs[0]).toMatchObject({ step: "judge", promptVersion: JUDGE_PROMPT_VERSION, model: "claude-opus-5-5" });
  });

  it("fails when the criteria do not line up one to one", async () => {
    const client = fakeClient([reply([{ index: 1, ...verdict(true) }])]);
    const r = await judge(createLoggedClient(client), testConfig, input);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/expected \[1,2\]/);
  });

  it("retries once on a reply that is not valid JSON, then gives up", async () => {
    const client = fakeClient(["nope", "still nope"]);
    const r = await judge(createLoggedClient(client), testConfig, input);
    expect(r.ok).toBe(false);
    expect(r.logs).toHaveLength(2);
  });

  it("accepts no criteria (tone and language only)", async () => {
    const client = fakeClient([reply([])]);
    const r = await judge(createLoggedClient(client), testConfig, { ...input, criteria: [] });
    expect(r.ok).toBe(true);
  });
});
