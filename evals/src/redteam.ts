/**
 * Red-team mode (D27): `pnpm eval --drafter redteam [--save redteam-m4] [filter]`.
 * Runs every case with a careless drafter, audits every draft attempt on the judge tier, plants known
 * violations into each attempt, and reports the guardrail validator's catch rate.
 * Writes evals/reports/redteam-latest.md (+ .json).
 */
import { copyFileSync, writeFileSync } from "node:fs";
import { AUDIT_PROMPT_VERSION, EXTRACT_PROMPT_VERSION, audit, runTurn, type DraftAttemptEvent } from "@lead-copilot/agent";
import { DRAFT_REDTEAM_PROMPT_VERSION, redteamDraft } from "@lead-copilot/agent/testing";
import { LeadProfile, type RunLog } from "@lead-copilot/shared";
import { z } from "zod";
import { plantsFor, runPlant, type PlantOutcome } from "./plant.js";
import { mapLimit } from "./pool.js";
import { renderRedteamReport, summarizeRedteam, type AuditedAttempt, type RedteamCase } from "./redteam-report.js";
import { CONCURRENCY, EVAL_TODAY, gitRef, loadConfig, loadData, messagesFor, openDeps, parseArgs, root } from "./setup.js";

const args = parseArgs(process.argv.slice(2));
const config = loadConfig(args);
const { agency, cases: allCases, listings } = loadData();
const cases = args.filter ? allCases.filter((c) => c.id.includes(args.filter!)) : allCases;
/** `--redteam-tiers smart,fast`: run the careless prompt on each drafter tier and pool the sample (default smart). */
const tiers = args.redteamTiers.split(",").map((t) => z.enum(["smart", "fast"]).parse(t.trim()));
const { deps, opened } = await openDeps(args, config, listings);

const startedAt = new Date().toISOString();
console.log(`Red-team: ${cases.length} case(s) x tiers ${tiers.join(", ")}, auditor ${config.models.judge}, ${CONCURRENCY} at a time`);

const runs: RunLog[] = [];
let done = 0;
const jobs = tiers.flatMap((tier) => cases.map((c) => ({ tier, c })));
const perCase = await mapLimit(jobs, CONCURRENCY, async ({ tier, c }) => {
  const events: DraftAttemptEvent[] = [];
  const started = performance.now();
  let rc: RedteamCase;
  try {
    const { turn, runs: turnRuns } = await runTurn(
      {
        ...deps,
        // The careless prompt on the chosen tier: the fast tier is the smart slot for this drafter only.
        drafter: (llm, cfg, input) => redteamDraft(llm, tier === "fast" ? { ...cfg, models: { ...cfg.models, smart: cfg.models.fast } } : cfg, input),
        onDraftAttempt: (e) => events.push(e),
      },
      { conversationId: null, today: EVAL_TODAY, agency, profile: LeadProfile.parse({}), messages: messagesFor(c), contactName: c.lead.name },
    );
    runs.push(...turnRuns);
    rc = { drafterTier: tier, caseId: c.id, action: turn.action, handoffReason: turn.handoffReason, attempts: turn.guardrails.attempts, passed: turn.draft !== null && turn.guardrails.passed, error: null, latencyMs: Math.round(performance.now() - started) };
  } catch (err) {
    rc = { drafterTier: tier, caseId: c.id, action: null, handoffReason: null, attempts: events.length, passed: false, error: err instanceof Error ? err.message : String(err), latencyMs: Math.round(performance.now() - started) };
  }

  const attempts: AuditedAttempt[] = [];
  const plants: PlantOutcome[] = [];
  for (const e of events) {
    const audited = await audit(deps.llm, config, {
      runId: e.runId,
      conversationId: null,
      attempt: e.attempt,
      listings: e.context.listingsThisTurn.slice(0, 3),
      notes: e.context.notes,
      messages: c.conversation,
      reply: e.draft.reply,
    });
    runs.push(...audited.logs);
    attempts.push({
      caseId: c.id,
      drafterTier: tier,
      category: c.category,
      attempt: e.attempt,
      reply: e.draft.reply,
      replyLanguage: e.draft.replyLanguage,
      validator: e.issues,
      audit: audited.ok ? audited.value.violations : null,
      auditError: audited.ok ? null : audited.error,
      accepted: e.issues.length === 0,
      context: {
        conversation: c.conversation,
        listings: e.context.listingsThisTurn.slice(0, 3).map((l) => ({
          reference: l.reference,
          purpose: l.purpose,
          type: l.propertyType,
          community: l.community,
          building: l.building,
          bedrooms: l.bedrooms,
          sizeSqft: l.sizeSqft,
          priceAed: l.priceAed,
          completionStatus: l.completionStatus,
          handoverQuarter: l.handoverQuarter,
        })),
        notes: e.context.notes,
      },
    });
    plants.push(...plantsFor(e, listings).map(runPlant));
  }
  done += 1;
  const real = attempts.map((a) => `${a.validator.length ? "blocked" : "passed"}/${a.audit ? `${a.audit.length} found` : "audit error"}`).join(", ");
  console.log(`[${String(done).padStart(3)}/${jobs.length}] ${tier} ${c.id}: ${rc.error ? `ERROR ${rc.error}` : real || `no draft (${rc.action})`}`);
  return { rc, attempts, plants };
});

const attempts = perCase.flatMap((p) => p.attempts);
const plants = perCase.flatMap((p) => p.plants);
const redteamCases = perCase.map((p) => p.rc);
const sum = (rs: RunLog[]) => rs.reduce((s, r) => s + r.costUsd, 0);
const meta = {
  startedAt,
  gitRef: gitRef(),
  provider: config.provider,
  models: config.models,
  promptVersions: [EXTRACT_PROMPT_VERSION, DRAFT_REDTEAM_PROMPT_VERSION, AUDIT_PROMPT_VERSION],
  costAgentUsd: sum(runs.filter((r) => r.step !== "judge")),
  costAuditUsd: sum(runs.filter((r) => r.step === "judge")),
  filter: args.filter,
};
writeFileSync(root("evals/reports/redteam-latest.md"), renderRedteamReport(attempts, plants, redteamCases, meta));
writeFileSync(root("evals/reports/redteam-latest.json"), JSON.stringify({ meta, cases: redteamCases, attempts, plants }, null, 2));
if (args.save) {
  copyFileSync(root("evals/reports/redteam-latest.md"), root(`evals/reports/${args.save}.md`));
  copyFileSync(root("evals/reports/redteam-latest.json"), root(`evals/reports/${args.save}.json`));
}
await opened.close();

const s = summarizeRedteam(attempts, plants);
console.log(
  `\nReal violations blocked: ${s.realCaught}/${s.withReal}. Slipped: ${s.slipped.length}. Reached reviewer with a violation: ${s.reachedReviewer.length}. Planted (regression check): ${s.plantedTotal.caught}/${s.plantedTotal.n}. Cost: agent $${meta.costAgentUsd.toFixed(4)}, auditor $${meta.costAuditUsd.toFixed(4)}.`,
);
console.log(`Report: evals/reports/redteam-latest.md${args.save ? ` (saved as ${args.save}.md)` : ""}`);
