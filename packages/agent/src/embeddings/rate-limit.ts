import type { RunLog } from "@lead-copilot/shared";
import { EmbeddingError } from "./client.js";
import { EmbedCallError, EmbeddingTimeoutError, type EmbedMeta, type LoggedEmbedder } from "./logging.js";
import type { EmbeddingInputType } from "./client.js";

/**
 * For offline scripts (db:embed, eval:retrieval) only: on a 429 or a timeout, wait and try again.
 * Voyage's limits without a payment method are 3 requests and 10K tokens per minute, so the default
 * wait is 25 s; a throttled account can also answer slower than the 3 s timeout.
 * Live turns never wait: they time out after 3 s and fall back to the default ranking (D19).
 */
export async function embedWithRateLimitRetry(
  embedder: LoggedEmbedder,
  texts: string[],
  inputType: EmbeddingInputType,
  meta: EmbedMeta,
  options: { waitMs?: number; maxAttempts?: number; sleep?: (ms: number) => Promise<void>; onWait?: (ms: number, attempt: number) => void } = {},
): Promise<{ vectors: number[][]; logs: RunLog[] }> {
  const waitMs = options.waitMs ?? 25_000;
  const maxAttempts = options.maxAttempts ?? 6;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const logs: RunLog[] = [];
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await embedder.embed(texts, inputType, { ...meta, meta: { ...meta.meta, attempt } });
      logs.push(r.log);
      return { vectors: r.vectors, logs };
    } catch (err) {
      if (!(err instanceof EmbedCallError)) throw err;
      logs.push(err.log);
      const retryable = (err.cause instanceof EmbeddingError && err.cause.status === 429) || err.cause instanceof EmbeddingTimeoutError;
      if (!retryable || attempt >= maxAttempts) throw Object.assign(err, { logs });
      options.onWait?.(waitMs, attempt);
      await sleep(waitMs);
    }
  }
}
