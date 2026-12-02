/**
 * pnpm deploy:seed — run once over SSH on the server after the first deploy (docs/DEPLOY.md). Safe to re-run.
 *   1. migrations (the API also runs them on start)
 *   2. agency and listings (db:load, upsert)
 *   3. listing embeddings with Voyage (db:embed, only missing or changed ones; skipped without VOYAGE_API_KEY)
 *   4. the recorded demo conversations (demo:load, shifted to now, without CRM sync)
 * Then restart the daemon: in demo mode the API re-syncs approved conversations into its in-process CRM on start (D30).
 * Needs DEMO_MODE=1, because step 4 replaces the agency's conversations. Runs as plain node from the build.
 */
import { readFileSync } from "node:fs";
import { EmbeddingConfigError, loadEmbeddingConfig } from "@lead-copilot/agent";
import { embedListings, loadSeed, migrate } from "@lead-copilot/mcp-inventory";
import { Agency, Listing } from "@lead-copilot/shared";
import { z } from "zod";
import { loadApiConfig } from "../src/config.js";
import { connectDb } from "../src/db.js";
import { loadDemoState, readDemoState } from "../src/demo.js";
import { loadDotEnv, repoPath } from "../src/paths.js";

loadDotEnv();
const config = loadApiConfig();
if (!config.demoMode) {
  console.error("deploy:seed replaces every conversation of the agency with the recorded demo. Set DEMO_MODE=1 in the site's .env to allow it.");
  process.exit(1);
}

const readJson = (p: string): unknown => JSON.parse(readFileSync(repoPath(p), "utf8"));
const step = (n: number, text: string) => console.log(`\n[${n}/4] ${text}`);
const sql = connectDb(config.databaseUrl, { max: 2 });
const summary: string[] = [];
try {
  try {
    await sql`SELECT 1`;
  } catch (err) {
    throw new Error(`Postgres is not reachable at DATABASE_URL (${err instanceof Error ? err.message || (err as { code?: string }).code : String(err)}). Is the database container running? docker ps`);
  }

  step(1, "Migrations");
  const applied = await migrate(sql, repoPath("db"));
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Up to date.");

  step(2, "Agency and listings (upsert)");
  const listings = z.array(Listing).parse(readJson("data/listings.json"));
  const seeded = await loadSeed(sql, Agency.parse(readJson("data/agency.json")), listings);
  console.log(`1 agency, ${seeded.agents} agents, ${seeded.listings} listings.`);
  summary.push(`listings: ${seeded.listings}`);

  step(3, "Listing embeddings (Voyage)");
  try {
    const r = await embedListings(sql, loadEmbeddingConfig(), listings);
    console.log(`${r.calls} call(s), ${r.tokens} tokens, $${r.costUsd.toFixed(6)} at list price.`);
    const done = Number((await sql<{ n: string }[]>`SELECT count(*) AS n FROM listings WHERE embedding IS NOT NULL AND embedding_model = ${r.model}`)[0]?.n ?? 0);
    summary.push(`embeddings: ${done}/${r.total} with ${r.model} (${r.stale} new this run)`);
  } catch (err) {
    if (!(err instanceof EmbeddingConfigError)) throw err;
    console.warn(`Skipped: ${err.message}. Soft ranking stays off until it is set; re-run this command after adding the key.`);
    summary.push("embeddings: skipped (no VOYAGE_API_KEY)");
  }

  step(4, "Demo conversations (replaces the agency's conversations)");
  const demo = await loadDemoState({ sql, crm: null }, config.agencyId, readDemoState(repoPath("data/demo/demo-state.json")), Date.now(), { syncCrm: false });
  console.log(`${demo.conversations} conversations loaded.`);
  summary.push(`demo conversations: ${demo.conversations}`);

  console.log(`\nDone. ${summary.join("; ")}.`);
  console.log("Next: restart the daemon in Forge (or: sudo supervisorctl restart <daemon>) so the API re-syncs the CRM and picks up the data.");
} catch (err) {
  console.error(`\ndeploy:seed failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 2 });
}
