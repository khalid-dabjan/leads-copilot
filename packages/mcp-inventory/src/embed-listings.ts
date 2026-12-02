import {
  EmbedCallError,
  LISTING_TEXT_VERSION,
  createEmbedder,
  createLoggedEmbedder,
  embedWithRateLimitRetry,
  listingEmbeddingHash,
  listingEmbeddingText,
  type EmbeddingConfig,
} from "@lead-copilot/agent";
import type { Listing, RunLog } from "@lead-copilot/shared";
import type { Db } from "./db.js";
import { staleEmbeddings, storeEmbeddings } from "./embeddings-store.js";
import { insertRunLogs } from "./runs.js";

/** Small batches keep each call well under the 3 s timeout, and under 10K tokens/min on a throttled account. */
const BATCH = 16;

export type EmbedSummary = { model: string; total: number; stale: number; calls: number; tokens: number; costUsd: number };

/**
 * Embed listings whose embedding is missing, from another model, or for changed text (D19). Idempotent:
 * a second run embeds nothing. Every call is a RunLog (step "embed") written to agent_runs.
 * Used by pnpm db:embed and pnpm deploy:seed.
 */
export async function embedListings(sql: Db, config: EmbeddingConfig, listingsIn: Listing[], log: (line: string) => void = console.log): Promise<EmbedSummary> {
  const embedder = createLoggedEmbedder(createEmbedder(config));
  const listings = new Map(listingsIn.map((l) => [l.id, l]));
  const hashes = new Map([...listings.values()].map((l) => [l.id, listingEmbeddingHash(l)]));
  const runId = crypto.randomUUID();
  const logs: RunLog[] = [];
  const stale = (await staleEmbeddings(sql, config.model, hashes)).filter((id) => listings.has(id));
  log(`${stale.length} of ${listings.size} listings need a ${config.model} embedding.`);
  try {
    for (let i = 0; i < stale.length; i += BATCH) {
      const batch = stale.slice(i, i + BATCH).map((id) => listings.get(id)!);
      let vectors: number[][];
      try {
        const r = await embedWithRateLimitRetry(embedder, batch.map(listingEmbeddingText), "document", { runId, conversationId: null, promptVersion: LISTING_TEXT_VERSION }, {
          onWait: (ms) => log(`  rate limited or slow, waiting ${Math.round(ms / 1000)} s`),
        });
        logs.push(...r.logs);
        vectors = r.vectors;
      } catch (err) {
        const failed = (err as { logs?: RunLog[] }).logs;
        logs.push(...(failed ?? (err instanceof EmbedCallError ? [err.log] : [])));
        throw err;
      }
      await storeEmbeddings(
        sql,
        batch.map((l, j) => ({ id: l.id, model: config.model, inputHash: hashes.get(l.id)!, vector: vectors[j]! })),
      );
      log(`  embedded ${Math.min(i + BATCH, stale.length)}/${stale.length}`);
    }
  } finally {
    await insertRunLogs(sql, logs).catch((e: unknown) => console.error("Could not write agent_runs:", e));
  }
  return {
    model: config.model,
    total: listings.size,
    stale: stale.length,
    calls: logs.length,
    tokens: logs.reduce((n, l) => n + l.inputTokens, 0),
    costUsd: logs.reduce((n, l) => n + l.costUsd, 0),
  };
}
