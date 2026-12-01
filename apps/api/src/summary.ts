import { RunsSummary, type AgentAction } from "@lead-copilot/shared";
import type { Db } from "./db.js";

/**
 * The runs dashboard, computed in SQL over a time window (M4 line "Runs dashboard").
 * Turns are draft rows (one per turn, superseded ones included: they cost money too).
 */
export async function runsSummary(sql: Db, agencyId: string, hours: number): Promise<RunsSummary> {
  const to = new Date();
  const from = new Date(to.getTime() - hours * 3600_000);

  const [turns, costs, latency, regen, failures, embed] = await Promise.all([
    sql<{ action: AgentAction; status: string; n: number }[]>`
      SELECT d.action, d.status, count(*)::int AS n
      FROM drafts d JOIN conversations c ON c.id = d.conversation_id
      WHERE c.agency_id = ${agencyId} AND d.created_at >= ${from} GROUP BY 1, 2`,
    sql<{ conversationId: string; leadName: string | null; costUsd: number }[]>`
      SELECT r.conversation_id AS "conversationId", c.lead_name AS "leadName", sum(r.cost_usd)::float8 AS "costUsd"
      FROM agent_runs r JOIN conversations c ON c.id = r.conversation_id
      WHERE c.agency_id = ${agencyId} AND r.created_at >= ${from}
      GROUP BY 1, 2 ORDER BY 3 DESC`,
    sql<{ ms: number }[]>`
      SELECT d.time_to_draft_ms AS ms FROM drafts d JOIN conversations c ON c.id = d.conversation_id
      WHERE c.agency_id = ${agencyId} AND d.created_at >= ${from} AND d.time_to_draft_ms IS NOT NULL ORDER BY 1`,
    sql<{ n: number }[]>`
      SELECT count(DISTINCT r.run_id)::int AS n FROM agent_runs r JOIN conversations c ON c.id = r.conversation_id
      WHERE c.agency_id = ${agencyId} AND r.created_at >= ${from} AND r.outcome = 'guardrail_fail'`,
    sql<{ conversationId: string; leadName: string | null; meta: Record<string, unknown>; at: Date }[]>`
      SELECT r.conversation_id AS "conversationId", c.lead_name AS "leadName", r.meta, r.created_at AS at
      FROM agent_runs r JOIN conversations c ON c.id = r.conversation_id
      WHERE c.agency_id = ${agencyId} AND r.created_at >= ${from} AND r.outcome = 'guardrail_fail'
      ORDER BY r.created_at DESC`,
    sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM agent_runs r JOIN conversations c ON c.id = r.conversation_id
      WHERE c.agency_id = ${agencyId} AND r.created_at >= ${from} AND r.step = 'embed' AND r.outcome = 'error'`,
  ]);

  const turnCount = turns.reduce((n, t) => n + t.n, 0);
  const actionMix = { ask: 0, recommend: 0, propose_viewing: 0, handoff: 0, close: 0 } as Record<AgentAction, number>;
  for (const t of turns) actionMix[t.action] += t.n;
  const byStatus = (s: string) => turns.filter((t) => t.status === s).reduce((n, t) => n + t.n, 0);
  const decided = byStatus("approved") + byStatus("edited") + byStatus("rejected");

  const issues = failures.flatMap((f) => {
    const details = Array.isArray(f.meta["issueDetails"]) ? (f.meta["issueDetails"] as { code: string; detail: string }[]) : [];
    const codes = Array.isArray(f.meta["issues"]) ? (f.meta["issues"] as string[]) : [];
    const list = details.length > 0 ? details : codes.map((code) => ({ code, detail: "" }));
    return list.map((i) => ({ conversationId: f.conversationId, leadName: f.leadName, code: i.code, detail: i.detail, at: f.at.toISOString() }));
  });
  const byCode = new Map<string, number>();
  for (const i of issues) byCode.set(i.code, (byCode.get(i.code) ?? 0) + 1);

  return RunsSummary.parse({
    window: { from: from.toISOString(), to: to.toISOString() },
    conversations: costs.length,
    turns: turnCount,
    costTotalUsd: costs.reduce((n, c) => n + c.costUsd, 0),
    medianCostPerConversationUsd: quantile(costs.map((c) => c.costUsd), 0.5),
    costPerConversation: costs,
    timeToFirstDraft: { p50Ms: quantile(latency.map((l) => l.ms), 0.5), p95Ms: quantile(latency.map((l) => l.ms), 0.95), samplesMs: latency.map((l) => l.ms) },
    actionMix,
    handoffRate: turnCount === 0 ? 0 : actionMix.handoff / turnCount,
    editRate: decided === 0 ? 0 : byStatus("edited") / decided,
    guardrailRegenerationRate: turnCount === 0 ? 0 : (regen[0]?.n ?? 0) / turnCount,
    guardrailFailures: { byCode: [...byCode].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count), recent: issues.slice(0, 10) },
    embedFallbacks: embed[0]?.n ?? 0,
  });
}

/** Nearest-rank quantile (same as the eval report). */
export function quantile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] ?? 0;
}

/** Cost of model calls today (Dubai calendar day), for the demo budget (D23). */
export async function costToday(sql: Db): Promise<number> {
  const [row] = await sql<{ usd: number }[]>`
    SELECT coalesce(sum(cost_usd), 0)::float8 AS usd FROM agent_runs
    WHERE created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Dubai') AT TIME ZONE 'Asia/Dubai')`;
  return row?.usd ?? 0;
}
