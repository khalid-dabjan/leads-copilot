import { DraftResult, ExtractorOutput } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fakeClient } from "../testing/fake-client.js";
import { createLoggedClient } from "./logging.js";
import { SCHEMA_LIMITS, callStructured, countOptional, countUnions, jsonOutput } from "./structured.js";

describe("jsonOutput", () => {
  it.each([
    ["ExtractorOutput", ExtractorOutput],
    ["DraftResult", DraftResult],
  ] as const)("sends %s flat: under the API limits, with no optional or union fields", (_, schema) => {
    const sent = jsonOutput(schema).format?.schema;
    expect(countOptional(sent)).toBeLessThanOrEqual(SCHEMA_LIMITS.optional);
    expect(countUnions(sent)).toBeLessThanOrEqual(SCHEMA_LIMITS.unions);
    expect(countOptional(sent)).toBe(0);
    expect(countUnions(sent)).toBe(0);
  });

  it("counts optional and union parameters like the API", () => {
    const schema = {
      type: "object",
      properties: { a: { type: ["string", "null"] }, b: { anyOf: [{ type: "integer" }, { type: "null" }] }, c: { type: "string" } },
      required: ["c"],
    };
    expect(countOptional(schema)).toBe(2);
    expect(countUnions(schema)).toBe(2);
  });
});

describe("callStructured", () => {
  const meta = { runId: "00000000-0000-4000-8000-000000000001", conversationId: null, step: "extract" as const, promptVersion: "t.v1" };
  const params = { model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user" as const, content: "x" }] };

  it("does not retry a 400 request error", async () => {
    const bad = Object.assign(new Error("400 invalid_request_error"), { status: 400 });
    const r = await callStructured(createLoggedClient(fakeClient([bad, '{"ok":true}'])), params, z.object({ ok: z.boolean() }), meta);
    expect(r.ok).toBe(false);
    expect(r.logs).toHaveLength(1);
  });

  it("retries a 429", async () => {
    const limited = Object.assign(new Error("429 rate_limit"), { status: 429 });
    const r = await callStructured(createLoggedClient(fakeClient([limited, '{"ok":true}'])), params, z.object({ ok: z.boolean() }), meta);
    expect(r.ok).toBe(true);
    expect(r.logs).toHaveLength(2);
  });
});
