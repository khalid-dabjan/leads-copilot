import { RunLog } from "@lead-copilot/shared";
import type { z } from "zod";
import type { MessagesClient } from "./client.js";
import { costUsd } from "./pricing.js";
import type { Message, MessageCreateParams } from "./types.js";

type RunStep = z.infer<typeof RunLog.shape.step>;

export type CallMeta = {
  runId: string;
  conversationId: string | null;
  step: RunStep;
  promptVersion: string;
  /** Extra fields for the log, e.g. `{ attempt: 2 }`. */
  meta?: Record<string, unknown>;
};

export type LoggedCall = { message: Message; log: RunLog };

/** A failed model call. Carries the RunLog so failures still count towards cost and latency. */
export class LlmCallError extends Error {
  override name = "LlmCallError";
  constructor(
    message: string,
    readonly log: RunLog,
    override readonly cause?: unknown,
  ) {
    super(message);
  }
}

export type LoggedClient = {
  call(params: MessageCreateParams, meta: CallMeta): Promise<LoggedCall>;
};

export type LoggingDeps = { now?: () => number };

/**
 * Wraps a MessagesClient so every call returns a RunLog alongside the response.
 * It does not store logs anywhere: the agent returns them and the caller persists them.
 */
export function createLoggedClient(client: MessagesClient, deps: LoggingDeps = {}): LoggedClient {
  const now = deps.now ?? (() => performance.now());

  return {
    async call(params, meta) {
      const started = now();
      const base = {
        runId: meta.runId,
        conversationId: meta.conversationId,
        step: meta.step,
        model: params.model,
        promptVersion: meta.promptVersion,
      };
      let message: Message;
      try {
        message = await client.messages.create(params);
      } catch (err) {
        const log = RunLog.parse({
          ...base,
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          latencyMs: Math.round(now() - started),
          outcome: "error",
          meta: { ...meta.meta, error: err instanceof Error ? err.message : String(err) },
        });
        throw new LlmCallError(`Model call failed (${meta.step}, ${params.model}): ${log.meta["error"]}`, log, err);
      }

      const { costUsd: cost, priceKnown } = costUsd(params.model, message.usage);
      const log = RunLog.parse({
        ...base,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
        costUsd: cost,
        latencyMs: Math.round(now() - started),
        outcome: "ok",
        meta: {
          ...meta.meta,
          stopReason: message.stop_reason,
          cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
          ...(priceKnown ? {} : { priceUnknown: true }),
        },
      });
      return { message, log };
    },
  };
}
