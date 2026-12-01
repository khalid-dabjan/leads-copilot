/**
 * pnpm db:embed — embed listings whose embedding is missing, from another model, or for changed text
 * (embedding_input_hash). Voyage voyage-4, input_type "document", 1024 dims (D19). Every call is a
 * RunLog (step "embed") written to agent_runs. Run pnpm db:load first.
 */
import {
  EmbedCallError,
  LISTING_TEXT_VERSION,
  createEmbedder,
  createLoggedEmbedder,
  embedWithRateLimitRetry,
  listingEmbeddingHash,
  listingEmbeddingText,
  loadEmbeddingConfig,
} from "@lead-copilot/agent";
import type { RunLog } from "@lead-copilot/shared";
import { connectDb } from "../src/db.js";
import { staleEmbeddings, storeEmbeddings } from "../src/embeddings-store.js";
import { insertRunLogs } from "../src/runs.js";
import { databaseUrl, loadListings } from "./env.js";

/** Small batches keep each call well under the 3 s timeout, and under 10K tokens/min on a throttled account. */
const BATCH = 16;

const config = loadEmbeddingConfig();
const embedder = createLoggedEmbedder(createEmbedder(config));
const listings = new Map(loadListings().map((l) => [l.id, l]));
const hashes = new Map([...listings.values()].map((l) => [l.id, listingEmbeddingHash(l)]));
const sql = connectDb(databaseUrl(), { max: 1 });
const runId = crypto.randomUUID();
const logs: RunLog[] = [];

try {
  const stale = (await staleEmbeddings(sql, config.model, hashes)).filter((id) => listings.has(id));
  console.log(`${stale.length} of ${listings.size} listings need a ${config.model} embedding.`);
  for (let i = 0; i < stale.length; i += BATCH) {
    const batch = stale.slice(i, i + BATCH).map((id) => listings.get(id)!);
    const texts = batch.map(listingEmbeddingText);
    let vectors: number[][];
    try {
      const r = await embedWithRateLimitRetry(embedder, texts, "document", { runId, conversationId: null, promptVersion: LISTING_TEXT_VERSION }, {
        onWait: (ms) => console.log(`  rate limited or slow, waiting ${Math.round(ms / 1000)} s`),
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
    console.log(`  embedded ${Math.min(i + BATCH, stale.length)}/${stale.length}`);
  }
  const tokens = logs.reduce((n, l) => n + l.inputTokens, 0);
  const cost = logs.reduce((n, l) => n + l.costUsd, 0);
  console.log(`Done: ${logs.length} call(s), ${tokens} tokens, $${cost.toFixed(6)} at list price.`);
} finally {
  await insertRunLogs(sql, logs).catch((e: unknown) => console.error("Could not write agent_runs:", e));
  await sql.end();
}
