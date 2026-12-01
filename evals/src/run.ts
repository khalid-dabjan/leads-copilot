/**
 * Eval runner (early M4 slice): every case in evals/cases/*.json through runTurn, deterministic
 * checks, report to evals/reports/latest.md (+ latest.json).
 *
 *   pnpm eval                  all cases
 *   pnpm eval handoff          only cases whose id contains "handoff"
 *   pnpm eval --provider bedrock
 *   pnpm eval --inventory memory   in-memory seed instead of mcp-inventory over Postgres (default: mcp)
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DRAFT_PROMPT_VERSION,
  EXTRACT_PROMPT_VERSION,
  LlmConfigError,
  LlmProvider,
  INVENTORY_KINDS,
  createLoggedClient,
  createMessagesClient,
  loadLlmConfig,
  openEmbedder,
  openInventory,
  runTurn,
  type LlmConfig,
  type OpenedInventory,
} from "@lead-copilot/agent";
import { Agency, EvalCase, LeadProfile, Listing } from "@lead-copilot/shared";
import { z } from "zod";
import { checkCase, type CheckResult } from "./checks.js";
import { mapLimit } from "./pool.js";
import { renderReport, summarize, type CaseResult } from "./report.js";

/** Fixed date so relative dates in cases ("end of Feb") resolve the same way on every run. */
const EVAL_TODAY = "2026-12-01";
const CONCURRENCY = 4;

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

const args = process.argv.slice(2).filter((a) => a !== "--");
const providerIdx = args.indexOf("--provider");
const providerArg = providerIdx >= 0 ? args.splice(providerIdx, 2)[1] : undefined;
const inventoryIdx = args.indexOf("--inventory");
const inventoryKind = z.enum(INVENTORY_KINDS).parse(inventoryIdx >= 0 ? args.splice(inventoryIdx, 2)[1] : "mcp");
const filter = args[0] ?? null;

let config: LlmConfig;
try {
  config = loadLlmConfig(process.env, providerArg ? { provider: LlmProvider.parse(providerArg) } : {});
} catch (err) {
  console.error(err instanceof LlmConfigError ? `Config error: ${err.message}` : err);
  process.exit(1);
}

const readJson = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));
const listings = z.array(Listing).parse(readJson("data/listings.json"));
const agency = Agency.parse(readJson("data/agency.json"));
const caseFiles = readdirSync(root("evals/cases")).filter((f) => f.endsWith(".json")).sort();
const allCases = caseFiles.flatMap((f) => z.array(EvalCase).parse(readJson(`evals/cases/${f}`)));
const dupes = allCases.map((c) => c.id).filter((id, i, a) => a.indexOf(id) !== i);
if (dupes.length > 0) throw new Error(`Duplicate case ids: ${dupes.join(", ")}`);
const cases = filter ? allCases.filter((c) => c.id.includes(filter)) : allCases;

const inventory = new Map(listings.map((l) => [l.id, l]));
let opened: OpenedInventory;
try {
  opened = await openInventory(inventoryKind, {
    listings,
    mcpEntry: root("packages/mcp-inventory/src/stdio.ts"),
    mcpCwd: root("packages/mcp-inventory"),
    databaseUrl: process.env["DATABASE_URL"],
  });
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
const soft = openEmbedder();
const deps = { llm: createLoggedClient(createMessagesClient(config)), config, tools: opened.tools, ...(soft.embedder ? { embedder: soft.embedder } : {}) };

async function runCase(c: EvalCase): Promise<CaseResult> {
  const messages = c.conversation.map((m, i) => ({ ...m, at: `${EVAL_TODAY}T09:${String(i).padStart(2, "0")}:00Z` }));
  const started = performance.now();
  try {
    const { turn, runs } = await runTurn(deps, { conversationId: null, today: EVAL_TODAY, agency, profile: LeadProfile.parse({}), messages });
    const latencyMs = Math.round(performance.now() - started);
    const checks = checkCase(c, turn, inventory);
    return {
      evalCase: c,
      turn,
      checks,
      passed: checks.every((x) => x.status !== "fail"),
      costUsd: runs.reduce((s, r) => s + r.costUsd, 0),
      latencyMs,
      modelCalls: runs.length,
      priceUnknown: runs.some((r) => r.meta["priceUnknown"] === true),
    };
  } catch (err) {
    const check: CheckResult = { name: "run", status: "fail", detail: err instanceof Error ? err.message : String(err) };
    return { evalCase: c, turn: null, checks: [check], passed: false, costUsd: 0, latencyMs: Math.round(performance.now() - started), modelCalls: 0, priceUnknown: false };
  }
}

function gitRef(): string {
  try {
    const sha = execSync("git rev-parse --short HEAD", { cwd: root("."), encoding: "utf8" }).trim();
    const dirty = execSync("git status --porcelain", { cwd: root("."), encoding: "utf8" }).trim() !== "";
    return `${sha}${dirty ? " (uncommitted changes)" : ""}`;
  } catch {
    return "unknown commit";
  }
}

const startedAt = new Date().toISOString();
console.log(`Running ${cases.length} case(s) from ${caseFiles.join(", ")}, ${CONCURRENCY} at a time, provider=${config.provider}, inventory=${opened.kind}, soft ranking ${soft.status}`);
let done = 0;
const results = await mapLimit(cases, CONCURRENCY, async (c) => {
  const r = await runCase(c);
  done += 1;
  const failed = r.checks.filter((x) => x.status === "fail").map((x) => x.name);
  console.log(`[${String(done).padStart(2)}/${cases.length}] ${r.passed ? "pass" : "FAIL"}  ${c.id}${failed.length ? `  (${failed.join(", ")})` : ""}`);
  return r;
});

const meta = {
  startedAt,
  today: EVAL_TODAY,
  provider: config.provider,
  inventory: opened.kind,
  softRanking: soft.status,
  models: config.models,
  promptVersions: [EXTRACT_PROMPT_VERSION, DRAFT_PROMPT_VERSION],
  gitRef: gitRef(),
  filter,
};
writeFileSync(root("evals/reports/latest.md"), renderReport(results, meta));
writeFileSync(
  root("evals/reports/latest.json"),
  JSON.stringify({ meta, results: results.map(({ evalCase, ...r }) => ({ id: evalCase.id, category: evalCase.category, ...r })) }, null, 2),
);

await opened.close();
const s = summarize(results);
console.log(`\n${s.passed}/${s.total} cases passed. Cost $${s.costUsd.toFixed(4)}. p50 ${s.p50} ms, p95 ${s.p95} ms.`);
console.log("Report: evals/reports/latest.md");
