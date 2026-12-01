import { describe, expect, it } from "vitest";
import { fakeClient, steppingClock } from "../testing/fake-client.js";
import { LlmCallError, createLoggedClient } from "./logging.js";

const meta = { runId: "00000000-0000-4000-8000-000000000001", conversationId: null, step: "extract" as const, promptVersion: "extract.v1" };
const params = { model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user" as const, content: "hi" }] };

describe("createLoggedClient", () => {
  it("returns the message with a RunLog of tokens, cost and latency", async () => {
    const llm = createLoggedClient(fakeClient([{ text: "ok", usage: { input_tokens: 1000, output_tokens: 200 } }]), {
      now: steppingClock(42),
    });
    const { message, log } = await llm.call(params, { ...meta, meta: { attempt: 1 } });
    expect(message.content[0]).toMatchObject({ type: "text", text: "ok" });
    expect(log).toMatchObject({
      runId: meta.runId,
      step: "extract",
      model: "claude-haiku-5-5",
      promptVersion: "extract.v1",
      inputTokens: 1000,
      outputTokens: 200,
      latencyMs: 42,
      outcome: "ok",
      meta: { attempt: 1, stopReason: "end_turn" },
    });
    expect(log.costUsd).toBeCloseTo((1000 * 0.1 + 200 * 0.5) / 1e6, 12);
    expect(log.meta["priceUnknown"]).toBeUndefined();
  });

  it("flags an unknown price and logs cost 0", async () => {
    const llm = createLoggedClient(fakeClient(["ok"]));
    const { log } = await llm.call({ ...params, model: "anthropic.claude-haiku-5-5" }, meta);
    expect(log.costUsd).toBe(0);
    expect(log.meta["priceUnknown"]).toBe(true);
  });

  it("throws LlmCallError carrying an error RunLog when the SDK call fails", async () => {
    const llm = createLoggedClient(fakeClient([new Error("overloaded")]), { now: steppingClock(7) });
    const err = await llm.call(params, meta).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmCallError);
    const log = (err as LlmCallError).log;
    expect(log).toMatchObject({ outcome: "error", inputTokens: 0, costUsd: 0, latencyMs: 7 });
    expect(log.meta["error"]).toBe("overloaded");
  });
});
