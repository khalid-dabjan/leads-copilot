import type { AgentAction, ConversationDetail, RunsSummary } from "@lead-copilot/shared";
import { MOCK_NOW } from "./fixture.js";

const quantile = (xs: number[], p: number) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] ?? 0;
};

/** The runs summary, computed from the mock conversations the way the API will compute it in SQL. */
export function mockSummary(conversations: ConversationDetail[]): RunsSummary {
  const drafts = conversations.flatMap((c) => c.drafts.map((d) => ({ c, d })));
  const costs = conversations.map((c) => ({ conversationId: c.id, leadName: c.leadName, costUsd: c.drafts.reduce((n, d) => n + d.costUsd, 0) })).sort((a, b) => b.costUsd - a.costUsd);
  const actionMix = { ask: 0, recommend: 0, propose_viewing: 0, handoff: 0, close: 0 } as Record<AgentAction, number>;
  for (const { d } of drafts) actionMix[d.action] += 1;
  const decided = drafts.filter(({ d }) => ["approved", "edited", "rejected"].includes(d.status));
  const firstDraft = conversations.map((c) => c.drafts[0]?.timeToDraftMs).filter((x): x is number => typeof x === "number");
  const regenerated = drafts.filter(({ d }) => d.regeneratedAfter.length > 0);
  return {
    window: { from: new Date(MOCK_NOW - 24 * 3600_000).toISOString(), to: new Date(MOCK_NOW).toISOString() },
    conversations: conversations.length,
    turns: drafts.length,
    costTotalUsd: costs.reduce((n, c) => n + c.costUsd, 0),
    medianCostPerConversationUsd: quantile(costs.map((c) => c.costUsd), 0.5),
    costPerConversation: costs,
    timeToFirstDraft: { p50Ms: quantile(firstDraft, 0.5), p95Ms: quantile(firstDraft, 0.95), samplesMs: drafts.map(({ d }) => d.timeToDraftMs ?? 0).filter(Boolean) },
    actionMix,
    handoffRate: actionMix.handoff / Math.max(1, drafts.length),
    editRate: decided.filter(({ d }) => d.status === "edited").length / Math.max(1, decided.length),
    guardrailRegenerationRate: regenerated.length / Math.max(1, drafts.length),
    guardrailFailures: {
      byCode: [{ code: "number_not_in_listings", count: 1 }],
      recent: regenerated.map(({ c, d }) => ({ conversationId: c.id, leadName: c.leadName, code: d.regeneratedAfter[0] ?? "", detail: '"AED 125,000" (price) does not match any cited listing', at: d.createdAt })),
    },
    embedFallbacks: 0,
  };
}
