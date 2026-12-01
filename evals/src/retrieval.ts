/**
 * Retrieval eval for soft queries (D19). Three rankings per case:
 *   without        default ranking (price band, move-in date, price)
 *   with           the case's query embedded as is
 *   via extractor  the query sent through the extractor first, as a lead message; its English
 *                  softQuery is embedded, and any structured filter it set (near metro, pets,
 *                  furnished) is applied, like a real turn
 *
 *   pnpm eval:retrieval                    Voyage + mcp-inventory over Postgres (run pnpm db:embed first)
 *   pnpm eval:retrieval --embedder fake    bag-of-words fake + in-memory inventory
 *   pnpm eval:retrieval --no-extractor     skip the extractor column (no Claude calls)
 *   pnpm eval:retrieval garden             only cases whose id contains "garden"
 *
 * Writes evals/reports/retrieval.md (or retrieval-fake.md).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  QUERY_TEXT_VERSION,
  createFakeEmbedder,
  createInMemoryInventory,
  createLoggedClient,
  createLoggedEmbedder,
  createMessagesClient,
  embedWithRateLimitRetry,
  extract,
  listingEmbeddingText,
  loadLlmConfig,
  openEmbedder,
  openInventory,
  passesHardFilters,
  type InventoryTools,
  type LoggedEmbedder,
} from "@lead-copilot/agent";
import { LeadProfile, Listing, ListingSearch, RetrievalCase, type RunLog } from "@lead-copilot/shared";
import { z } from "zod";

const EVAL_TODAY = "2026-12-01";
const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

const args = process.argv.slice(2).filter((a) => a !== "--");
const embedderIdx = args.indexOf("--embedder");
const mode = z.enum(["voyage", "fake"]).parse(embedderIdx >= 0 ? args[embedderIdx + 1] : "voyage");
const viaExtractor = !args.includes("--no-extractor");
const filter = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--embedder") ?? null;

const readJson = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));
const listings = z.array(Listing).parse(readJson("data/listings.json"));
const cases = z.array(RetrievalCase).parse(readJson("evals/retrieval/cases.json")).filter((c) => !filter || c.id.includes(filter));

export function isRelevant(l: Listing, r: RetrievalCase["relevant"]): boolean {
  if (r.view && !(l.view !== null && r.view.includes(l.view))) return false;
  if (r.amenitiesAll && !r.amenitiesAll.every((a) => l.amenities.includes(a))) return false;
  if (r.amenitiesAny && !r.amenitiesAny.some((a) => l.amenities.includes(a))) return false;
  if (r.nearMetro !== undefined && l.nearMetro !== r.nearMetro) return false;
  if (r.petsAllowed !== undefined && l.petsAllowed !== r.petsAllowed) return false;
  if (r.furnished !== undefined && l.furnished !== r.furnished) return false;
  return true;
}

/** The wish has a structured field the extractor can set instead of a soft query. */
function structuredEquivalent(r: RetrievalCase["relevant"]): string | null {
  const keys = (["nearMetro", "petsAllowed", "furnished"] as const).filter((k) => r[k] !== undefined);
  return keys.length > 0 ? keys.join(", ") : null;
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

type Ranked = { ids: string[]; note: string | null };
type ExtractorView = { softQuery: string; filters: string[]; ranked: Ranked; relevant: Set<string> };
type Row = { c: RetrievalCase; survivors: number; relevant: Set<string>; invalid: string | null; without: Ranked; withEmb: Ranked; extractor: ExtractorView | null };

const precision = (ids: string[], rel: Set<string>) => (ids.length === 0 ? 0 : ids.filter((id) => rel.has(id)).length / ids.length);
const hit = (ids: string[], rel: Set<string>) => (ids.some((id) => rel.has(id)) ? 1 : 0);
const relevantFor = (search: ListingSearch, c: RetrievalCase) =>
  new Set(listings.filter((l) => l.status === "active" && passesHardFilters(l, search) && isRelevant(l, c.relevant)).map((l) => l.id));

const { tools, embedder, label, close } = await setup();
const llmConfig = viaExtractor ? loadLlmConfig() : null;
const llm = llmConfig ? createLoggedClient(createMessagesClient(llmConfig)) : null;
const runId = crypto.randomUUID();
const logs: RunLog[] = [];
const cache = new Map<string, number[]>();

async function embedQuery(text: string, caseId: string): Promise<number[]> {
  const cached = cache.get(text);
  if (cached) return cached;
  const { vectors, logs: callLogs } = await embedWithRateLimitRetry(embedder, [text], "query", { runId, conversationId: null, promptVersion: QUERY_TEXT_VERSION }, {
    onWait: (ms) => console.log(`  ${caseId}: rate limited, waiting ${Math.round(ms / 1000)} s`),
  });
  logs.push(...callLogs);
  const v = vectors[0] ?? [];
  cache.set(text, v);
  return v;
}

async function rank(search: ListingSearch, text: string | null, caseId: string): Promise<Ranked> {
  const queryEmbedding = text ? { model: embedder.model, vector: await embedQuery(text, caseId) } : null;
  const r = await tools.searchListings({ search: { ...search, softQuery: text }, queryEmbedding });
  return { ids: r.listings.map((l) => l.id), note: text && r.ranking !== "semantic" ? r.rankingNote : null };
}

const rows: Row[] = [];
try {
  const communities = await tools.listCommunities();
  for (const c of cases) {
    const search = ListingSearch.parse({ ...c.search, limit: 3 });
    const survivors = listings.filter((l) => l.status === "active" && passesHardFilters(l, search));
    const rel = relevantFor(search, c);
    const invalid =
      survivors.length <= 3
        ? `only ${survivors.length} survivors: top 3 cannot change`
        : rel.size === 0
          ? "no relevant survivor"
          : rel.size === survivors.length
            ? "every survivor is relevant"
            : null;

    const without = await rank(search, null, c.id);
    const withEmb = await rank(search, c.query, c.id);

    let extractor: ExtractorView | null = null;
    if (llm && llmConfig) {
      const r = await extract(llm, llmConfig, {
        runId,
        conversationId: null,
        today: EVAL_TODAY,
        communities,
        profile: LeadProfile.parse({}),
        messages: [{ direction: "inbound", body: c.query, at: `${EVAL_TODAY}T09:00:00Z` }],
      });
      logs.push(...r.logs);
      if (r.ok) {
        const { profile, hints } = r.value;
        // Like buildSearch: structured wishes become filters on top of the case's hard filters,
        // including property types ("فيلا" -> villa), which then no longer appear in the softQuery.
        const structured = {
          ...(profile.propertyTypes.length > 0 ? { propertyTypes: profile.propertyTypes } : {}),
          ...(hints.nearMetro ? { nearMetro: true } : {}),
          ...(profile.petsAllowed === true ? { petsAllowed: true } : {}),
          ...(profile.furnished !== null ? { furnished: profile.furnished } : {}),
        };
        const xSearch = ListingSearch.parse({ ...c.search, ...structured, limit: 3 });
        const softQuery = hints.softQuery.trim();
        extractor = {
          softQuery,
          filters: Object.entries(structured).map(([k, v]) => `${k}=${v}`),
          ranked: await rank(xSearch, softQuery || null, c.id),
          relevant: relevantFor(xSearch, c),
        };
      }
    }
    rows.push({ c, survivors: survivors.length, relevant: rel, invalid, without, withEmb, extractor });
    console.log(`  ${c.id} done`);
  }
} finally {
  await close();
}

// ---------- report ----------
const scored = rows.filter((r) => r.invalid === null && r.withEmb.note === null);
const avg = (f: (r: Row) => number, rs: Row[]) => (rs.length === 0 ? 0 : rs.reduce((s, r) => s + f(r), 0) / rs.length);
const pct = (x: number) => `${Math.round(x * 100)}%`;
const xPrec = (r: Row) => (r.extractor ? precision(r.extractor.ranked.ids, r.relevant) : NaN);
const xHit = (r: Row) => (r.extractor ? hit(r.extractor.ranked.ids, r.relevant) : NaN);
const withX = viaExtractor;

const lines: string[] = [
  "# Retrieval eval (soft queries)",
  "",
  `Run ${new Date().toISOString()}.${filter ? ` Filtered to cases matching "${filter}".` : ""} Embedder: ${label}.${withX && llmConfig ? ` Extractor: ${llmConfig.models.fast}.` : ""} ${cases.length} cases, ${scored.length} scored.`,
  "",
  "- **without**: default ranking (price band, move-in date, price).",
  "- **with**: the case's query embedded as is; similarity buckets inside the price band (D21).",
  ...(withX ? ["- **via extractor**: the query sent to the extractor as a lead message; its English softQuery is embedded and any structured filter it set (property type, near metro, pets, furnished) is applied, as in a real turn. Relevance is judged on the case's own hard filters."] : []),
  "",
  "## Summary",
  "",
  `| Languages | Cases | precision@3 without | with | ${withX ? "via extractor | " : ""}hit@3 without | with | ${withX ? "via extractor | " : ""}best possible precision@3 |`,
  `| --- | --- | --- | --- | ${withX ? "--- | " : ""}--- | --- | ${withX ? "--- | " : ""}--- |`,
];
for (const lang of ["all", "en", "ar", "arabizi"] as const) {
  const rs = scored.filter((r) => lang === "all" || r.c.language === lang);
  if (rs.length === 0) continue;
  lines.push(
    `| ${lang} | ${rs.length} | ${pct(avg((r) => precision(r.without.ids, r.relevant), rs))} | ${pct(avg((r) => precision(r.withEmb.ids, r.relevant), rs))} | ${withX ? `${pct(avg(xPrec, rs))} | ` : ""}${pct(avg((r) => hit(r.without.ids, r.relevant), rs))} | ${pct(avg((r) => hit(r.withEmb.ids, r.relevant), rs))} | ${withX ? `${pct(avg(xHit, rs))} | ` : ""}${pct(avg((r) => Math.min(3, r.relevant.size) / 3, rs))} |`,
  );
}

const embedLogs = logs.filter((l) => l.step === "embed");
const extractLogs = logs.filter((l) => l.step === "extract");
const okEmbed = embedLogs.filter((l) => l.outcome === "ok").map((l) => l.latencyMs).sort((a, b) => a - b);
const usd = (ls: RunLog[]) => `$${ls.reduce((s, l) => s + l.costUsd, 0).toFixed(6)}`;
lines.push("");
lines.push(`Query embeddings: ${embedLogs.length} calls (${okEmbed.length} ok), median ${okEmbed[Math.floor((okEmbed.length - 1) / 2)] ?? 0} ms, ${usd(embedLogs)}.`);
if (extractLogs.length > 0) lines.push(`Extractor: ${extractLogs.length} calls, ${usd(extractLogs)}.`);
lines.push("");

lines.push("## Cases", "");
lines.push(
  `| Case | Lang | Query | Structured equivalent | Survivors | Relevant | without | with | ${withX ? "via extractor | Extractor output | " : ""}Top 3 with (relevant *) |`,
  `| --- | --- | --- | --- | --- | --- | --- | --- | ${withX ? "--- | --- | " : ""}--- |`,
);
for (const r of rows) {
  const mark = (ids: string[]) => ids.map((id) => (r.relevant.has(id) ? `${id}*` : id)).join(", ");
  const status = r.invalid ? `invalid: ${r.invalid}` : r.withEmb.note ? `not scored: ${r.withEmb.note}` : null;
  const x = r.extractor;
  const xOut = x ? [x.softQuery ? `softQuery "${x.softQuery}"` : "no softQuery", ...x.filters].join("; ") : "extractor failed";
  const xCols = withX ? `${status || !x ? "-" : pct(precision(x.ranked.ids, r.relevant))} | ${xOut} | ` : "";
  lines.push(
    `| ${r.c.id} | ${r.c.language} | ${r.c.query} | ${structuredEquivalent(r.c.relevant) ?? "-"} | ${r.survivors} | ${r.relevant.size} | ${status ?? pct(precision(r.without.ids, r.relevant))} | ${status ? "-" : pct(precision(r.withEmb.ids, r.relevant))} | ${xCols}${status ? "-" : mark(r.withEmb.ids)} |`,
  );
}
const out = root(mode === "fake" ? "evals/reports/retrieval-fake.md" : "evals/reports/retrieval.md");
writeFileSync(out, lines.join("\n") + "\n");

console.log(`${label}: ${scored.length}/${cases.length} cases scored.`);
console.log(
  `precision@3 without ${pct(avg((r) => precision(r.without.ids, r.relevant), scored))}, with ${pct(avg((r) => precision(r.withEmb.ids, r.relevant), scored))}${withX ? `, via extractor ${pct(avg(xPrec, scored))}` : ""}`,
);
for (const r of rows.filter((x) => x.invalid || x.withEmb.note)) console.log(`  ${r.c.id}: ${r.invalid ?? r.withEmb.note}`);
console.log(`Report: ${out.replace(root(""), "")}`);
