/**
 * Eval runner: every case in evals/cases/*.json through runTurn, deterministic checks, then the model
 * judge on every draft (D26). Failing cases are rerun to tell consistent failures from intermittent ones.
 * Report to evals/reports/latest.md (+ latest.json).
 *
 *   pnpm eval                        all cases
 *   pnpm eval handoff                only cases whose id contains "handoff"
 *   pnpm eval --save baseline-m4     also copy the report to evals/reports/baseline-m4.md
 *   pnpm eval --reruns 0             no reruns of failing cases (default 2)
 *   pnpm eval --no-judge             deterministic checks only (cheap rerun after a validator change)
 *   pnpm eval --drafter redteam      red-team mode: careless drafter, guardrail catch rate (D27)
 *   pnpm eval --provider bedrock
 *   pnpm eval --inventory memory     in-memory seed instead of mcp-inventory over Postgres (default: mcp)
 */
import { copyFileSync, writeFileSync } from "node:fs";
import { DRAFT_PROMPT_VERSION, EXTRACT_PROMPT_VERSION, JUDGE_PROMPT_VERSION, judge, runTurn } from "@lead-copilot/agent";
import { LeadProfile, type EvalCase, type RunLog } from "@lead-copilot/shared";
import { checkCase, judgeChecks, type CheckResult, type JudgeOutcome } from "./checks.js";
import { judgeInputFor } from "./judge-input.js";
import { mapLimit } from "./pool.js";
import { renderReport, summarize, type CaseResult, type RunAttempt } from "./report.js";
import { CONCURRENCY, EVAL_TODAY, gitRef, loadConfig, loadData, messagesFor, openDeps, parseArgs, root } from "./setup.js";

const args = parseArgs(process.argv.slice(2));
if (args.drafter === "redteam") {
  await import("./redteam.js");
} else {
  await main();
}

async function main() {
  const config = loadConfig(args);
  const { agency, caseFiles, cases: allCases, inventory, listings } = loadData();
  const cases = args.filter ? allCases.filter((c) => c.id.includes(args.filter!)) : allCases;
  const { deps, opened, softRanking } = await openDeps(args, config, listings);

  /** One full attempt at a case: the turn, the deterministic checks, the judge. */
  async function attempt(c: EvalCase): Promise<RunAttempt> {
    const started = performance.now();
    const runs: RunLog[] = [];
    try {
      const { turn, runs: turnRuns } = await runTurn(deps, { conversationId: null, today: EVAL_TODAY, agency, profile: LeadProfile.parse({}), messages: messagesFor(c), contactName: c.lead.name });
      const latencyMs = Math.round(performance.now() - started);
      runs.push(...turnRuns);
      let outcome: JudgeOutcome = { kind: "skipped", why: "no draft" };
      let judgeLatencyMs = 0;
      if (turn.draft && args.judge) {
        const t0 = performance.now();
        const judged = await judge(deps.llm, config, { runId: turn.runId, conversationId: null, ...judgeInputFor(c, turn.draft.reply, agency.toneGuide) });
        judgeLatencyMs = Math.round(performance.now() - t0);
        runs.push(...judged.logs);
        outcome = judged.ok ? { kind: "judged", result: judged.value } : { kind: "error", error: judged.error };
      }
      const checks = [...checkCase(c, turn, inventory), ...judgeChecks(c, turn, outcome)];
      return { turn, checks, outcome, latencyMs, judgeLatencyMs, runs };
    } catch (err) {
      const check: CheckResult = { name: "run", status: "fail", detail: err instanceof Error ? err.message : String(err) };
      return { turn: null, checks: [check], outcome: { kind: "skipped", why: "run error" }, latencyMs: Math.round(performance.now() - started), judgeLatencyMs: 0, runs };
    }
  }

  const passed = (a: RunAttempt) => a.checks.every((x) => x.status !== "fail");
  const failedNames = (a: RunAttempt) => a.checks.filter((x) => x.status === "fail").map((x) => x.name);

  const startedAt = new Date().toISOString();
  console.log(
    `Running ${cases.length} case(s) from ${caseFiles.join(", ")}, ${CONCURRENCY} at a time, provider=${config.provider}, inventory=${opened.kind}, soft ranking ${softRanking}, judge ${config.models.judge}`,
  );
  let done = 0;
  const first = await mapLimit(cases, CONCURRENCY, async (c) => {
    const a = await attempt(c);
    done += 1;
    const f = failedNames(a);
    console.log(`[${String(done).padStart(2)}/${cases.length}] ${passed(a) ? "pass" : "FAIL"}  ${c.id}${f.length ? `  (${f.join(", ")})` : ""}`);
    return a;
  });

  // Rerun every failing case to see whether the failure is consistent or intermittent.
  const failing = cases.map((c, i) => ({ c, i })).filter(({ i }) => !passed(first[i]!));
  const reruns = new Map<number, RunAttempt[]>();
  if (args.reruns > 0 && failing.length > 0) {
    console.log(`\nRerunning ${failing.length} failing case(s) ${args.reruns} more time(s)...`);
    const jobs = failing.flatMap(({ c, i }) => Array.from({ length: args.reruns }, () => ({ c, i })));
    const out = await mapLimit(jobs, CONCURRENCY, async ({ c, i }) => ({ i, a: await attempt(c) }));
    for (const { i, a } of out) reruns.set(i, [...(reruns.get(i) ?? []), a]);
    for (const { c, i } of failing) {
      const all = [first[i]!, ...(reruns.get(i) ?? [])];
      console.log(`  ${c.id}: failed ${all.filter((a) => !passed(a)).length}/${all.length}`);
    }
  }

  const results: CaseResult[] = cases.map((c, i) => {
    const a = first[i]!;
    const extra = reruns.get(i) ?? [];
    const agentRuns = (x: RunAttempt) => x.runs.filter((r) => r.step !== "judge");
    const judgeRuns = (x: RunAttempt) => x.runs.filter((r) => r.step === "judge");
    const sum = (rs: RunLog[]) => rs.reduce((s, r) => s + r.costUsd, 0);
    return {
      evalCase: c,
      turn: a.turn,
      checks: a.checks,
      passed: passed(a),
      judge: a.outcome,
      costUsd: sum(agentRuns(a)),
      judgeCostUsd: sum(judgeRuns(a)),
      rerunCostUsd: extra.reduce((s, x) => s + sum(x.runs), 0),
      latencyMs: a.latencyMs,
      judgeLatencyMs: a.judgeLatencyMs,
      modelCalls: agentRuns(a).length,
      priceUnknown: [a, ...extra].some((x) => x.runs.some((r) => r.meta["priceUnknown"] === true)),
      reruns: extra.map((x) => ({ passed: passed(x), failed: failedNames(x), action: x.turn?.action ?? null })),
      runs: a.runs,
    };
  });

  const meta = {
    startedAt,
    today: EVAL_TODAY,
    provider: config.provider,
    inventory: opened.kind,
    softRanking,
    models: config.models,
    promptVersions: [EXTRACT_PROMPT_VERSION, DRAFT_PROMPT_VERSION, JUDGE_PROMPT_VERSION],
    gitRef: gitRef(),
    filter: args.filter,
    reruns: args.reruns,
  };
  writeFileSync(root("evals/reports/latest.md"), renderReport(results, meta));
  writeFileSync(
    root("evals/reports/latest.json"),
    JSON.stringify({ meta, results: results.map(({ evalCase, ...r }) => ({ id: evalCase.id, category: evalCase.category, conversation: evalCase.conversation, leadName: evalCase.lead.name, judgeCriteria: evalCase.expect.judgeCriteria ?? [], ...r })) }, null, 2),
  );
  if (args.save) {
    copyFileSync(root("evals/reports/latest.md"), root(`evals/reports/${args.save}.md`));
    copyFileSync(root("evals/reports/latest.json"), root(`evals/reports/${args.save}.json`));
  }

  await opened.close();
  const s = summarize(results);
  console.log(
    `\n${s.passed}/${s.total} cases passed (${s.consistent} consistent failures, ${s.intermittent} intermittent). Agent $${s.costUsd.toFixed(4)}, judge $${s.judgeCostUsd.toFixed(4)}, reruns $${s.rerunCostUsd.toFixed(4)}. p50 ${s.p50} ms, p95 ${s.p95} ms.`,
  );
  console.log(`Report: evals/reports/latest.md${args.save ? ` (saved as ${args.save}.md)` : ""}`);
}
