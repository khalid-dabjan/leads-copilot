import type { AgentTurn, EvalCase } from "@lead-copilot/shared";
import { CHECK_NAMES, type CheckResult } from "./checks.js";

export type CaseResult = {
  evalCase: EvalCase;
  turn: AgentTurn | null;
  checks: CheckResult[];
  passed: boolean;
  costUsd: number;
  /** Wall-clock time for the whole turn (time to first draft). */
  latencyMs: number;
  modelCalls: number;
  priceUnknown: boolean;
};

export type ReportMeta = {
  startedAt: string;
  today: string;
  provider: string;
  inventory: string;
  softRanking: string;
  models: { fast: string; smart: string };
  promptVersions: string[];
  gitRef: string;
  filter: string | null;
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

export function summarize(results: CaseResult[]) {
  const passed = results.filter((r) => r.passed).length;
  const latencies = results.map((r) => r.latencyMs);
  const cost = results.reduce((s, r) => s + r.costUsd, 0);
  return {
    total: results.length,
    passed,
    costUsd: cost,
    costPerCase: results.length ? cost / results.length : 0,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
  };
}

export function renderReport(results: CaseResult[], meta: ReportMeta): string {
  const s = summarize(results);
  const out: string[] = [];

  out.push("# Eval report", "");
  out.push(`Run ${meta.startedAt} on ${meta.gitRef}. Provider ${meta.provider}, inventory ${meta.inventory}, soft ranking ${meta.softRanking} (fast ${meta.models.fast}, smart ${meta.models.smart}). Prompts ${meta.promptVersions.join(", ")}. Today fixed to ${meta.today}.`);
  if (meta.filter) out.push("", `Filtered to cases matching "${meta.filter}".`);
  out.push("", "Deterministic checks only. Model-judged criteria are listed as not judged yet.", "");

  out.push("## Summary", "");
  out.push(`- Cases passed: **${s.passed}/${s.total} (${pct(s.passed, s.total)})**`);
  out.push(`- Cost: ${usd(s.costUsd)} total, ${usd(s.costPerCase)} per case${results.some((r) => r.priceUnknown) ? " (some model prices unknown, counted as 0)" : ""}`);
  out.push(`- Latency per turn: p50 ${s.p50} ms, p95 ${s.p95} ms`);
  const notJudged = results.reduce((n, r) => n + r.checks.filter((c) => c.status === "not_judged").length, 0);
  out.push(`- Cases with judge criteria not judged yet: ${notJudged}`, "");

  out.push("## By category", "", "| Category | Passed | Rate |", "| --- | --- | --- |");
  const categories = [...new Set(results.map((r) => r.evalCase.category))].sort();
  for (const cat of categories) {
    const rs = results.filter((r) => r.evalCase.category === cat);
    const p = rs.filter((r) => r.passed).length;
    out.push(`| ${cat} | ${p}/${rs.length} | ${pct(p, rs.length)} |`);
  }
  out.push("");

  out.push("## By check", "", "| Check | Passed | Failed | Not judged |", "| --- | --- | --- | --- |");
  for (const name of [...CHECK_NAMES, "run" as const]) {
    const cs = results.flatMap((r) => r.checks.filter((c) => c.name === name));
    if (cs.length === 0) continue;
    const count = (st: CheckResult["status"]) => cs.filter((c) => c.status === st).length;
    out.push(`| ${name} | ${count("pass")}/${cs.length} | ${count("fail")} | ${count("not_judged")} |`);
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
    out.push(`| ${r.evalCase.id} | ${r.evalCase.category} | ${action} | ${r.passed ? "pass" : "**FAIL**"} | ${cols.join(" | ")} | ${usd(r.costUsd)} | ${r.latencyMs} ms |`);
  }
  out.push("");

  const failures = results.filter((r) => !r.passed);
  out.push("## Failures", "");
  if (failures.length === 0) out.push("None.", "");
  for (const r of failures) {
    out.push(`### ${r.evalCase.id}`, "", `${r.evalCase.description}`, "");
    for (const c of r.checks.filter((x) => x.status === "fail")) out.push(`- **${c.name}**: ${cell(c.detail)}`);
    out.push("");
    if (r.turn?.draft) {
      out.push("Draft:", "", ...r.turn.draft.reply.split("\n").map((l) => `> ${l}`), "");
    } else if (r.turn) {
      out.push(`No draft (action ${r.turn.action}).`, "");
    }
  }

  const judged = results.filter((r) => r.checks.some((c) => c.status === "not_judged"));
  if (judged.length > 0) {
    out.push("## Not judged yet", "");
    for (const r of judged) {
      out.push(`- **${r.evalCase.id}**: ${r.evalCase.expect.judgeCriteria?.join(" / ")}`);
    }
    out.push("");
  }
  return out.join("\n");
}
