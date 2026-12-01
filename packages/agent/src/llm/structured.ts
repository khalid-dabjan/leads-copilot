import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { RunLog } from "@lead-copilot/shared";
import type { z } from "zod";
import { LlmCallError, type CallMeta, type LoggedClient } from "./logging.js";
import type { Message, MessageCreateParams, OutputConfig } from "./types.js";

/**
 * `output_config` asking the model for JSON matching `schema` (structured outputs, both providers).
 * Keep schemas sent this way flat and fully required: see SCHEMA_LIMITS and D17.
 */
export function jsonOutput(schema: z.ZodType): OutputConfig {
  const { schema: jsonSchema } = zodOutputFormat(schema);
  return { format: { type: "json_schema", schema: jsonSchema } };
}

/**
 * The API's documented schema limits (structured outputs docs, checked 2026-12-01). There is also an
 * undocumented "too complex" limit on the compiled grammar, which the nested ExtractionResult hit
 * even under both of these.
 */
export const SCHEMA_LIMITS = { optional: 24, unions: 16 } as const;

type JsonSchema = { [key: string]: unknown };

const isObject = (v: unknown): v is JsonSchema => typeof v === "object" && v !== null && !Array.isArray(v);

/** Count parameters not listed in `required`, as the API limit does. */
export function countOptional(node: unknown): number {
  if (Array.isArray(node)) return node.reduce((n: number, v) => n + countOptional(v), 0);
  if (!isObject(node)) return 0;
  let self = 0;
  const props = node["properties"];
  if (isObject(props)) {
    const required = new Set(Array.isArray(node["required"]) ? node["required"].map(String) : []);
    self = Object.keys(props).filter((k) => !required.has(k)).length;
  }
  return self + Object.values(node).reduce((n: number, v) => n + countOptional(v), 0);
}

/** Count union-typed parameters the way the API limit does (type arrays and anyOf). */
export function countUnions(node: unknown): number {
  if (Array.isArray(node)) return node.reduce((n: number, v) => n + countUnions(v), 0);
  if (!isObject(node)) return 0;
  const self = (Array.isArray(node["type"]) ? 1 : 0) + (Array.isArray(node["anyOf"]) ? 1 : 0);
  return self + Object.values(node).reduce((n: number, v) => n + countUnions(v), 0);
}

export type Parsed<T> = { ok: true; data: T } | { ok: false; error: string };

/** Validate a model reply against the shared zod schema. Truncation and refusals count as failures. */
export function parseJsonReply<T extends z.ZodType>(message: Message, schema: T): Parsed<z.infer<T>> {
  if (message.stop_reason === "max_tokens") return { ok: false, error: "reply truncated (max_tokens)" };
  if (message.stop_reason === "refusal") return { ok: false, error: "model refused" };
  const text = message.content
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("")
    .trim();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: `not JSON: ${text.slice(0, 120)}` };
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    return { ok: false, error: result.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
  }
  return { ok: true, data: result.data };
}

export type StepResult<T> = { ok: true; value: T; logs: RunLog[] } | { ok: false; error: string; logs: RunLog[] };

/**
 * One structured model call with the retry policy from CLAUDE.md: an API error or a reply that fails
 * the zod schema gets one retry; after that the caller hands off. Every attempt leaves a RunLog.
 */
export async function callStructured<T extends z.ZodType>(
  llm: LoggedClient,
  params: Omit<MessageCreateParams, "output_config">,
  schema: T,
  meta: CallMeta,
  maxAttempts = 2,
): Promise<StepResult<z.infer<T>>> {
  const logs: RunLog[] = [];
  let lastError = "no attempt made";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const callMeta = { ...meta, meta: { ...meta.meta, attempt } };
    try {
      const { message, log } = await llm.call({ ...params, output_config: jsonOutput(schema) }, callMeta);
      const parsed = parseJsonReply(message, schema);
      if (parsed.ok) {
        logs.push(log);
        return { ok: true, value: parsed.data, logs };
      }
      lastError = parsed.error;
      logs.push({ ...log, outcome: "error", meta: { ...log.meta, parseError: parsed.error } });
    } catch (err) {
      if (!(err instanceof LlmCallError)) throw err;
      lastError = err.message;
      logs.push(err.log);
      if (!isRetryable(err)) break;
    }
  }
  return { ok: false, error: lastError, logs };
}

/** A 4xx other than timeout or rate limit means the request itself is wrong; retrying cannot help. */
function isRetryable(err: LlmCallError): boolean {
  const cause = err.cause;
  const status = typeof cause === "object" && cause !== null && "status" in cause ? cause.status : undefined;
  if (typeof status !== "number") return true;
  return !(status >= 400 && status < 500 && status !== 408 && status !== 429);
}
