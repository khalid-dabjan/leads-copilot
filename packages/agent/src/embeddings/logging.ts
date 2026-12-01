import { RunLog } from "@lead-copilot/shared";
import { costUsd } from "../llm/pricing.js";
import type { Embedder, EmbeddingInputType } from "./client.js";

/**
 * Every embedding call times out after this long. A soft query is a nice-to-have: when the provider
 * hangs, the turn goes on with the hard-filtered results in the default order (D19).
 */
export const EMBED_TIMEOUT_MS = 3000;

export type EmbedMeta = { runId: string; conversationId: string | null; promptVersion: string; meta?: Record<string, unknown> };

/** The provider did not answer within the timeout. */
export class EmbeddingTimeoutError extends Error {
  override name = "EmbeddingTimeoutError";
}

export class EmbedCallError extends Error {
  override name = "EmbedCallError";
  constructor(
    message: string,
    readonly log: RunLog,
    override readonly cause?: unknown,
  ) {
    super(message);
  }
}

export type LoggedEmbedder = {
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], inputType: EmbeddingInputType, meta: EmbedMeta): Promise<{ vectors: number[][]; log: RunLog }>;
};

/** Wrap an Embedder: a timeout on every call, and a RunLog (step "embed") for every call, failed or not. */
export function createLoggedEmbedder(embedder: Embedder, deps: { now?: () => number; timeoutMs?: number } = {}): LoggedEmbedder {
  const now = deps.now ?? (() => performance.now());
  const timeoutMs = deps.timeoutMs ?? EMBED_TIMEOUT_MS;

  return {
    model: embedder.model,
    dimensions: embedder.dimensions,
    async embed(texts, inputType, meta) {
      const started = now();
      const base = { runId: meta.runId, conversationId: meta.conversationId, step: "embed" as const, model: embedder.model, promptVersion: meta.promptVersion, outputTokens: 0 };
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new EmbeddingTimeoutError(`embedding timed out after ${timeoutMs} ms`));
        }, timeoutMs);
      });
      try {
        const res = await Promise.race([embedder.embed(texts, inputType, { signal: controller.signal }), timeout]);
        const { costUsd: cost, priceKnown } = costUsd(embedder.model, usage(res.totalTokens));
        const log = RunLog.parse({
          ...base,
          inputTokens: res.totalTokens,
          costUsd: cost,
          latencyMs: Math.round(now() - started),
          outcome: "ok",
          meta: { ...meta.meta, inputType, texts: texts.length, ...(priceKnown ? {} : { priceUnknown: true }) },
        });
        return { vectors: res.vectors, log };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const log = RunLog.parse({
          ...base,
          inputTokens: 0,
          costUsd: 0,
          latencyMs: Math.round(now() - started),
          outcome: "error",
          meta: { ...meta.meta, inputType, texts: texts.length, error: message },
        });
        throw new EmbedCallError(`Embedding failed (${embedder.model}): ${message}`, log, err);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Embeddings bill input tokens only. */
function usage(totalTokens: number) {
  return { input_tokens: totalTokens, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null, cache_creation: null } as Parameters<typeof costUsd>[1];
}
