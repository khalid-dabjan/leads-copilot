/**
 * pnpm db:embed — embed listings whose embedding is missing, from another model, or for changed text
 * (embedding_input_hash). Voyage voyage-4, input_type "document", 1024 dims (D19). Every call is a
 * RunLog (step "embed") written to agent_runs. Run pnpm db:load first.
 */
import { loadEmbeddingConfig } from "@lead-copilot/agent";
import { connectDb } from "../src/db.js";
import { embedListings } from "../src/embed-listings.js";
import { databaseUrl, loadListings } from "./env.js";

const sql = connectDb(databaseUrl(), { max: 1 });
try {
  const r = await embedListings(sql, loadEmbeddingConfig(), loadListings());
  console.log(`Done: ${r.calls} call(s), ${r.tokens} tokens, $${r.costUsd.toFixed(6)} at list price.`);
} finally {
  await sql.end();
}
