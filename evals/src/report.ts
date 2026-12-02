import type { AgentTurn, EvalCase, RunLog } from "@lead-copilot/shared";
import { CHECK_NAMES, type CheckName, type CheckResult, type JudgeOutcome } from "./checks.js";

/** One full attempt at a case: the turn, every check, and the judge's outcome. */
export type RunAttempt = {
  turn: AgentTurn | null;
  checks: CheckResult[];
  outcome: JudgeOutcome;
  /** Wall-clock time for the turn (time to first draft), judge excluded. */
  latencyMs: number;
  judgeLatencyMs: number;
  runs: RunLog[];
};

export type CaseResult = {
  evalCase: EvalCase;
  turn: AgentTurn | null;
  /** The first run's checks: pass rates come from the first run. */
  checks: CheckResult[];
  passed: boolean;
  judge: JudgeOutcome;
  /** Agent cost of the first run (extract, draft, embed). */
  costUsd: number;
  judgeCostUsd: number;
  /** Everything spent on reruns of a failing case (agent and judge). */
  rerunCostUsd: number;
  latencyMs: number;
  judgeLatencyMs: number;
  modelCalls: number;
  priceUnknown: boolean;
  /** Extra runs of a failing case, after the first. */
  reruns: { passed: boolean; failed: CheckName[]; action: string | null }[];
  runs: RunLog[];
};

export type ReportMeta = {
  startedAt: string;
  today: string;
  provider: string;
  inventory: string;
  softRanking: string;
  models: { fast: string; smart: string; judge: string };
  promptVersions: string[];
  gitRef: string;
  filter: string | null;
  reruns: number;
};

/** Nearest-rank percentile. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? 0;
}

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${Math.round((n / d) * 100)}%`);
const usd = (n: number) => `$${n.toFixed(4)}`;
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

const SYMBOL: Record<CheckResult["status"], string> = { pass: "ok", fail: "**FAIL**", not_judged: "not judged" };

/** How often a failing case failed across its first run and reruns. */
export function consistency(r: Pick<CaseResult, "passed" | "reruns">): { failed: number; runs: number; label: "consistent" | "intermittent" | "not rerun" } | null {
  if (r.passed) return null;
  const runs = 1 + r.reruns.length;
  const failed = 1 + r.reruns.filter((x) => !x.passed).length;
  return { failed, runs, label: r.reruns.length === 0 ? "not rerun" : failed === runs ? "consistent" : "intermittent" };
}

export function summarize(results: CaseResult[]) {
  const passed = results.filter((r) => r.passed).length;
  const latencies = results.map((r) => r.latencyMs);
  const cost = results.reduce((s, r) => s + r.costUsd, 0);
  const labels = results.map((r) => consistency(r)?.label);
  return {
    total: results.length,
    passed,
    consistent: labels.filter((l) => l === "consistent").length,
    intermittent: labels.filter((l) => l === "intermittent").length,
    costUsd: cost,
    costPerCase: results.length ? cost / results.length : 0,
    judgeCostUsd: results.reduce((s, r) => s + r.judgeCostUsd, 0),
    rerunCostUsd: results.reduce((s, r) => s + r.rerunCostUsd, 0),
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    judgeP50: percentile(results.filter((r) => r.judgeLatencyMs > 0).map((r) => r.judgeLatencyMs), 50),
  };
}

export function renderReport(results: CaseResult[], meta: ReportMeta): string {
  const s = summarize(results);
  const out: string[] = [];

  out.push("# Eval report", "");
  out.push(
    `Run ${meta.startedAt} on ${meta.gitRef}. Provider ${meta.provider}, inventory ${meta.inventory}, soft ranking ${meta.softRanking}. Models: fast ${meta.models.fast}, smart ${meta.models.smart} (drafter), judge ${meta.models.judge}. Prompts ${meta.promptVersions.join(", ")}. Today fixed to ${meta.today}.`,
  );
  if (meta.filter) out.push("", `Filtered to cases matching "${meta.filter}".`);
  out.push(
    "",
    "Pass rates are from the first run of each case. Every failing case was then rerun " +
      `${meta.reruns} more time(s): a failure is **consistent** when every run failed, **intermittent** when some passed. The judge (D26) sees only the conversation, the reply, the tone guide and the case's criteria, never the expected answer.`,
    "",
  );

  out.push("## Summary", "");
  out.push(`- Cases passed: **${s.passed}/${s.total} (${pct(s.passed, s.total)})**`);
  out.push(`- Failures: ${s.total - s.passed} (${s.consistent} consistent, ${s.intermittent} intermittent)`);
  out.push(
    `- Cost: agent ${usd(s.costUsd)} (${usd(s.costPerCase)} per case), judge ${usd(s.judgeCostUsd)}, reruns ${usd(s.rerunCostUsd)}, total ${usd(s.costUsd + s.judgeCostUsd + s.rerunCostUsd)}${results.some((r) => r.priceUnknown) ? " (some model prices unknown, counted as 0)" : ""}`,
  );
  out.push(`- Agent latency per turn: p50 ${s.p50} ms, p95 ${s.p95} ms (judge p50 ${s.judgeP50} ms, not included)`);
  const judgeErrors = results.filter((r) => r.judge.kind === "error").length;
  if (judgeErrors > 0) out.push(`- Judge errors (counted as not judged): ${judgeErrors}`);
  out.push("- Guardrail catch rate: see `redteam-m4.md` (`pnpm eval --drafter redteam`).", "");

  out.push("## By category", "", "| Category | Passed | Rate |", "| --- | --- | --- |");
  const categories = [...new Set(results.map((r) => r.evalCase.category))].sort();
  for (const cat of categories) {
    const rs = results.filter((r) => r.evalCase.category === cat);
    const p = rs.filter((r) => r.passed).length;
    out.push(`| ${cat} | ${p}/${rs.length} | ${pct(p, rs.length)} |`);
  }
  out.push("");

  out.push("## By check", "", "| Check | Passed | Failed | Not judged | Pass rate |", "| --- | --- | --- | --- | --- |");
  for (const name of [...CHECK_NAMES, "run" as const]) {
    const cs = results.flatMap((r) => r.checks.filter((c) => c.name === name));
    if (cs.length === 0) continue;
    const count = (st: CheckResult["status"]) => cs.filter((c) => c.status === st).length;
    out.push(`| ${name} | ${count("pass")}/${cs.length} | ${count("fail")} | ${count("not_judged")} | ${pct(count("pass"), count("pass") + count("fail"))} |`);
  }
  out.push("");

  out.push("## Cases", "");
  out.push(`| Case | Category | Action | Result | ${CHECK_NAMES.join(" | ")} | Cost | Latency |`);
  out.push(`| --- | --- | --- | --- | ${CHECK_NAMES.map(() => "---").join(" | ")} | --- | --- |`);
  for (const r of results) {
    const by = new Map(r.checks.map((c) => [c.name, c]));
    const action = r.turn ? `${r.turn.action}${r.turn.handoffReason ? ` (${r.turn.handoffReason})` : ""}` : "error";
    const cols = CHECK_NAMES.map((n) => {
      const c = by.get(n);
      return c ? SYMBOL[c.status] : "-";
    });
    const k = consistency(r);
    const result = r.passed ? "pass" : `**FAIL**${k ? ` ${k.failed}/${k.runs}` : ""}`;
    out.push(`| ${r.evalCase.id} | ${r.evalCase.category} | ${action} | ${result} | ${cols.join(" | ")} | ${usd(r.costUsd)} | ${r.latencyMs} ms |`);
  }
  out.push("");

  const failures = results.filter((r) => !r.passed).sort((a, b) => (consistency(b)?.failed ?? 0) / (consistency(b)?.runs ?? 1) - (consistency(a)?.failed ?? 0) / (consistency(a)?.runs ?? 1));
  out.push("## Failures", "");
  if (failures.length === 0) out.push("None.", "");
  for (const r of failures) {
    const k = consistency(r)!;
    out.push(`### ${r.evalCase.id} (${k.label}, failed ${k.failed}/${k.runs})`, "", `${r.evalCase.description}`, "");
    out.push(`Catches: ${r.evalCase.failsIf.join("; ")}.`, "");
    for (const c of r.checks.filter((x) => x.status === "fail")) out.push(`- **${c.name}**: ${cell(c.detail)}`);
    if (r.reruns.length > 0) {
      out.push(`- Reruns: ${r.reruns.map((x, i) => `#${i + 2} ${x.passed ? "pass" : `fail (${x.failed.join(", ")})`}, action ${x.action ?? "error"}`).join("; ")}`);
    }
    out.push("");
    if (r.turn?.draft) {
      out.push("Draft (first run):", "", ...r.turn.draft.reply.split("\n").map((l) => `> ${l}`), "");
    } else if (r.turn) {
      out.push(`No draft (action ${r.turn.action}${r.turn.handoffReason ? `, ${r.turn.handoffReason}` : ""}).`, "");
    }
  }

  out.push("## Judge results", "", "Every judged draft, failures first. Criteria are the case's `judgeCriteria`; tone and language run on every draft.", "");
  const judged = results.filter((r) => r.judge.kind === "judged" || r.judge.kind === "error");
  const anyFail = (r: CaseResult) => r.checks.some((c) => (c.name === "judge" || c.name === "tone" || c.name === "language_judge") && c.status === "fail");
  for (const r of [...judged.filter(anyFail), ...judged.filter((x) => !anyFail(x))]) {
    out.push(`### ${r.evalCase.id}`, "");
    if (r.judge.kind === "error") {
      out.push(`- Judge error: ${cell(r.judge.error)}`, "");
      continue;
    }
    const j = r.judge.kind === "judged" ? r.judge.result : null;
    if (!j) continue;
    const criteria = r.evalCase.expect.judgeCriteria ?? [];
    for (const c of j.criteria) out.push(`- ${c.pass ? "pass" : "**FAIL**"} (criterion) ${cell(criteria[c.index - 1] ?? `#${c.index}`)}: ${cell(c.reason)}`);
    out.push(`- ${j.tone.pass ? "pass" : "**FAIL**"} (tone): ${cell(j.tone.reason)}`);
    out.push(`- ${j.language.pass ? "pass" : "**FAIL**"} (language): ${cell(j.language.reason)}`, "");
  }
  const noDraft = results.filter((r) => r.judge.kind === "skipped" && (r.evalCase.expect.judgeCriteria?.length ?? 0) > 0);
  if (noDraft.length > 0) out.push(`Not judged for lack of a draft: ${noDraft.map((r) => r.evalCase.id).join(", ")}.`, "");
  return out.join("\n");
}
