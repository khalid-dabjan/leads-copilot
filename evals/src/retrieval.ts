/**
 * Retrieval eval for soft queries (D19): hit@3 and precision@3 with vs without embeddings.
 *
 *   pnpm eval:retrieval                    Voyage + mcp-inventory over Postgres (run pnpm db:embed first)
 *   pnpm eval:retrieval --embedder fake    bag-of-words fake + in-memory inventory (no network; checks the cases)
 *
 * Writes evals/reports/retrieval.md (or retrieval-fake.md).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  QUERY_TEXT_VERSION,
  createFakeEmbedder,
  createInMemoryInventory,
  createLoggedEmbedder,
  embedWithRateLimitRetry,
  listingEmbeddingText,
  openEmbedder,
  openInventory,
  passesHardFilters,
  type InventoryTools,
  type LoggedEmbedder,
} from "@lead-copilot/agent";
import { Listing, ListingSearch, RetrievalCase, type RunLog } from "@lead-copilot/shared";
import { z } from "zod";

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

const args = process.argv.slice(2).filter((a) => a !== "--");
const embedderIdx = args.indexOf("--embedder");
const mode = z.enum(["voyage", "fake"]).parse(embedderIdx >= 0 ? args[embedderIdx + 1] : "voyage");

const readJson = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));
const listings = z.array(Listing).parse(readJson("data/listings.json"));
const cases = z.array(RetrievalCase).parse(readJson("evals/retrieval/cases.json"));

export function isRelevant(l: Listing, r: RetrievalCase["relevant"]): boolean {
  if (r.view && !(l.view !== null && r.view.includes(l.view))) return false;
  if (r.amenitiesAll && !r.amenitiesAll.every((a) => l.amenities.includes(a))) return false;
  if (r.amenitiesAny && !r.amenitiesAny.some((a) => l.amenities.includes(a))) return false;
  if (r.nearMetro !== undefined && l.nearMetro !== r.nearMetro) return false;
  if (r.petsAllowed !== undefined && l.petsAllowed !== r.petsAllowed) return false;
  if (r.furnished !== undefined && l.furnished !== r.furnished) return false;
  return true;
}

async function setup(): Promise<{ tools: InventoryTools; embedder: LoggedEmbedder; label: string; close: () => Promise<void> }> {
  if (mode === "fake") {
    const fake = createFakeEmbedder();
    const docs = await fake.embed(listings.map(listingEmbeddingText), "document");
    const embeddings = new Map(listings.map((l, i) => [l.id, { model: fake.model, vector: docs.vectors[i] ?? [] }]));
    return { tools: createInMemoryInventory(listings, { embeddings }), embedder: createLoggedEmbedder(fake), label: `fake (${fake.model}), in-memory inventory`, close: async () => {} };
  }
  const { embedder, status } = openEmbedder();
  if (!embedder) throw new Error(`Soft ranking is ${status}. Fix .env, or run with --embedder fake.`);
  const inv = await openInventory("mcp", {
    listings,
    mcpEntry: root("packages/mcp-inventory/src/stdio.ts"),
    mcpCwd: root("packages/mcp-inventory"),
    databaseUrl: process.env["DATABASE_URL"],
  });
  return { tools: inv.tools, embedder, label: `${embedder.model}, mcp-inventory over Postgres`, close: inv.close };
}

type Row = {
  c: RetrievalCase;
  survivors: number;
  relevant: number;
  invalid: string | null;
  without: string[];
  withEmb: string[];
  note: string | null;
};

const precision = (ids: string[], rel: Set<string>) => (ids.length === 0 ? 0 : ids.filter((id) => rel.has(id)).length / ids.length);
const hit = (ids: string[], rel: Set<string>) => (ids.some((id) => rel.has(id)) ? 1 : 0);

const { tools, embedder, label, close } = await setup();
const runId = crypto.randomUUID();
const logs: RunLog[] = [];
const rows: Row[] = [];
try {
  for (const c of cases) {
    const search = ListingSearch.parse({ ...c.search, softQuery: c.query, limit: 3 });
    const survivors = listings.filter((l) => l.status === "active" && passesHardFilters(l, search));
    const rel = new Set(survivors.filter((l) => isRelevant(l, c.relevant)).map((l) => l.id));
    const invalid =
      survivors.length <= 3
        ? `only ${survivors.length} survivors: top 3 cannot change`
        : rel.size === 0
          ? "no relevant survivor"
          : rel.size === survivors.length
            ? "every survivor is relevant"
            : null;

    const without = (await tools.searchListings({ search, queryEmbedding: null })).listings.map((l) => l.id);
    const { vectors, logs: callLogs } = await embedWithRateLimitRetry(embedder, [c.query], "query", { runId, conversationId: null, promptVersion: QUERY_TEXT_VERSION }, {
      onWait: (ms) => console.log(`  ${c.id}: rate limited, waiting ${Math.round(ms / 1000)} s`),
    });
    logs.push(...callLogs);
    const r = await tools.searchListings({ search, queryEmbedding: { model: embedder.model, vector: vectors[0] ?? [] } });
    rows.push({ c, survivors: survivors.length, relevant: rel.size, invalid, without, withEmb: r.listings.map((l) => l.id), note: r.ranking === "semantic" ? null : r.rankingNote });
  }
} finally {
  await close();
}

// ---------- report ----------
const scored = rows.filter((r) => r.invalid === null && r.note === null);
const rel = (r: Row) => new Set(listings.filter((l) => l.status === "active" && passesHardFilters(l, ListingSearch.parse({ ...r.c.search }))).filter((l) => isRelevant(l, r.c.relevant)).map((l) => l.id));
const avg = (f: (r: Row) => number, rs: Row[]) => (rs.length === 0 ? 0 : rs.reduce((s, r) => s + f(r), 0) / rs.length);
const pct = (x: number) => `${Math.round(x * 100)}%`;

const lines: string[] = [
  "# Retrieval eval (soft queries)",
  "",
  `Run ${new Date().toISOString()}. Embedder: ${label}. ${cases.length} cases, ${scored.length} scored.`,
  "",
  "Without embeddings = default ranking (price band, move-in date, price). With = similarity buckets inside the price band (D21).",
  "",
  "## Summary",
  "",
  "| Languages | Cases | hit@3 without | hit@3 with | precision@3 without | precision@3 with | best possible precision@3 |",
  "| --- | --- | --- | --- | --- | --- | --- |",
];
for (const lang of ["all", "en", "ar", "arabizi"] as const) {
  const rs = scored.filter((r) => lang === "all" || r.c.language === lang);
  if (rs.length === 0) continue;
  lines.push(
    `| ${lang} | ${rs.length} | ${pct(avg((r) => hit(r.without, rel(r)), rs))} | ${pct(avg((r) => hit(r.withEmb, rel(r)), rs))} | ${pct(avg((r) => precision(r.without, rel(r)), rs))} | ${pct(avg((r) => precision(r.withEmb, rel(r)), rs))} | ${pct(avg((r) => Math.min(3, r.relevant) / 3, rs))} |`,
  );
}
const cost = logs.reduce((s, l) => s + l.costUsd, 0);
const tokens = logs.reduce((s, l) => s + l.inputTokens, 0);
const ok = logs.filter((l) => l.outcome === "ok");
const latencies = ok.map((l) => l.latencyMs).sort((a, b) => a - b);
const median = latencies[Math.floor((latencies.length - 1) / 2)] ?? 0;
lines.push("", `Query embedding latency: median ${median} ms over ${ok.length} successful calls.`);
lines.push("", `Query embeddings: ${logs.length} calls, ${tokens} tokens, $${cost.toFixed(6)}${logs.some((l) => l.meta["priceUnknown"]) ? " (price unknown, counted as 0)" : ""}.`, "");
lines.push("## Cases", "", "| Case | Lang | Query | Survivors | Relevant | precision@3 without | precision@3 with | Top 3 with (relevant marked *) |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
for (const r of rows) {
  const R = rel(r);
  const mark = (ids: string[]) => ids.map((id) => (R.has(id) ? `${id}*` : id)).join(", ");
  const status = r.invalid ? `invalid: ${r.invalid}` : r.note ? `not scored: ${r.note}` : null;
  lines.push(
    `| ${r.c.id} | ${r.c.language} | ${r.c.query} | ${r.survivors} | ${r.relevant} | ${status ?? pct(precision(r.without, R))} | ${status ? "-" : pct(precision(r.withEmb, R))} | ${status ? "-" : mark(r.withEmb)} |`,
  );
}
const out = root(mode === "fake" ? "evals/reports/retrieval-fake.md" : "evals/reports/retrieval.md");
writeFileSync(out, lines.join("\n") + "\n");

const all = scored;
console.log(`${label}: ${all.length}/${cases.length} cases scored.`);
console.log(`hit@3 ${pct(avg((r) => hit(r.without, rel(r)), all))} -> ${pct(avg((r) => hit(r.withEmb, rel(r)), all))}, precision@3 ${pct(avg((r) => precision(r.without, rel(r)), all))} -> ${pct(avg((r) => precision(r.withEmb, rel(r)), all))}`);
for (const r of rows.filter((x) => x.invalid || x.note)) console.log(`  ${r.c.id}: ${r.invalid ?? r.note}`);
console.log(`Report: ${out.replace(root(""), "")}`);
