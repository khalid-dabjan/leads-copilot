import type { AgentAction } from "@lead-copilot/shared";
import { Link } from "react-router";
import { ACTION_LABEL, ISSUE_LABEL, leadLabel, percent, relative, seconds, usd } from "../lib/format.js";
import { useDashboardData } from "../data/index.js";
import { ChartCard, DataTable, Histogram, RankedBars, SegmentedBar, StatTile, type Bin } from "./charts.js";

/** Colour follows the action's meaning (teal: the agent replied, amber: a human is needed, zinc: closed), never its rank. */
const ACTION_COLOR: Record<AgentAction, string> = {
  recommend: "var(--color-action-recommend)",
  ask: "var(--color-action-ask)",
  propose_viewing: "var(--color-action-viewing)",
  handoff: "var(--color-action-handoff)",
  close: "var(--color-action-close)",
};
const ACTIONS: AgentAction[] = ["recommend", "ask", "propose_viewing", "handoff", "close"];

export function RunsDashboard() {
  const { now, summary: s, phones, state } = useDashboardData();
  if (!s) {
    return <div className="flex h-full items-center justify-center text-[13px] text-zinc-500">{state === "error" ? "Could not load the runs summary. Is the API running?" : "Loading runs"}</div>;
  }
  const label = (id: string, name: string | null) => leadLabel(name, phones[id] ?? "");

  const binSize = 2000;
  const top = Math.max(14_000, Math.ceil(Math.max(...s.timeToFirstDraft.samplesMs) / binSize) * binSize);
  const bins: Bin[] = Array.from({ length: top / binSize }, (_, i) => ({
    label: `${(i * binSize) / 1000}-${((i + 1) * binSize) / 1000}s`,
    count: s.timeToFirstDraft.samplesMs.filter((ms) => ms >= i * binSize && ms < (i + 1) * binSize).length,
  }));

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1200px] px-8 py-6">
        <header className="mb-5 flex items-end justify-between">
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight">Runs</h1>
            <p className="mt-0.5 text-[13px] text-zinc-500">Every model call is logged with tokens, cost and latency. Costs at list price.</p>
          </div>
          <div className="rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-700">Last 24 hours</div>
        </header>

        <div className="mb-4 grid grid-cols-6 gap-3">
          <StatTile label="Conversations" value={String(s.conversations)} sub={`${s.turns} turns`} />
          <StatTile label="Cost per conversation" value={usd(s.medianCostPerConversationUsd)} sub={`median, ${usd(s.costTotalUsd)} total`} />
          <StatTile label="Time to first draft" value={seconds(s.timeToFirstDraft.p50Ms)} sub={`p50, p95 ${seconds(s.timeToFirstDraft.p95Ms)}`} />
          <StatTile label="Edit rate" value={percent(s.editRate)} sub="of decided drafts" />
          <StatTile label="Regenerated" value={percent(s.guardrailRegenerationRate)} sub="turns, after a guardrail failure" />
          <StatTile label="Handoff rate" value={percent(s.handoffRate)} sub="turns handed to a human" />
        </div>

        <ChartCard
          className="mb-4"
          title="Action mix"
          subtitle={`What the agent chose, across ${s.turns} turns`}
          table={<DataTable head={["Action", "Turns", "Share"]} rows={ACTIONS.map((a) => [ACTION_LABEL[a] ?? a, s.actionMix[a] ?? 0, percent((s.actionMix[a] ?? 0) / Math.max(1, s.turns))])} />}
        >
          <SegmentedBar
            segments={ACTIONS.map((a) => ({ key: a, label: ACTION_LABEL[a] ?? a, value: s.actionMix[a] ?? 0, color: ACTION_COLOR[a] }))}
            format={(v, share) => `${v} turn${v === 1 ? "" : "s"} (${percent(share)})`}
          />
        </ChartCard>

        <div className="mb-4 grid grid-cols-2 gap-4">
          <ChartCard
            title="Time to draft"
            subtitle="From the lead's message to a draft in the queue"
            table={<DataTable head={["Bucket", "Turns"]} rows={bins.map((b) => [b.label, b.count])} />}
          >
            <Histogram bins={bins} markers={[{ label: `p95 ${seconds(s.timeToFirstDraft.p95Ms)}`, at: s.timeToFirstDraft.p95Ms / binSize }]} />
          </ChartCard>
          <ChartCard
            title="Cost per conversation"
            subtitle="All model calls, highest first"
            table={<DataTable head={["Lead", "Cost"]} rows={s.costPerConversation.map((c) => [label(c.conversationId, c.leadName), usd(c.costUsd)])} />}
          >
            <RankedBars rows={s.costPerConversation.map((c) => ({ key: c.conversationId, label: label(c.conversationId, c.leadName), value: c.costUsd }))} format={usd} />
          </ChartCard>
        </div>

        <section className="rounded-xl border border-zinc-200 bg-white p-4">
          <header className="mb-3">
            <h3 className="text-[13px] font-semibold">Guardrail failures</h3>
            <p className="mt-0.5 text-xs text-zinc-500">Drafts the validator rejected before anyone saw them. Each was regenerated once; a second failure hands off.</p>
          </header>
          {s.guardrailFailures.byCode.length === 0 ? (
            <p className="text-xs text-zinc-500">No guardrail failures in this window.</p>
          ) : (
          <div className="grid grid-cols-[220px_1fr] gap-6">
            <ul className="flex flex-col gap-1.5">
              {s.guardrailFailures.byCode.map((g) => (
                <li key={g.code} className="flex items-center justify-between rounded-md bg-zinc-50 px-3 py-1.5 text-xs">
                  <span>{ISSUE_LABEL[g.code] ?? g.code}</span>
                  <span className="tnum font-semibold">{g.count}</span>
                </li>
              ))}
            </ul>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 text-[11px] text-zinc-500">
                  <th className="py-1.5 font-medium">Lead</th>
                  <th className="py-1.5 font-medium">Issue</th>
                  <th className="py-1.5 font-medium">Detail</th>
                  <th className="py-1.5 text-right font-medium">When</th>
                </tr>
              </thead>
              <tbody>
                {s.guardrailFailures.recent.map((f) => (
                  <tr key={f.conversationId + f.at} className="border-b border-zinc-100">
                    <td className="py-2">
                      <Link to={`/?c=${f.conversationId}&tab=run`} className="font-medium text-teal-800 hover:underline">
                        {f.leadName ?? "Unknown"}
                      </Link>
                    </td>
                    <td className="py-2">{ISSUE_LABEL[f.code] ?? f.code}</td>
                    <td className="py-2 font-mono text-[11px] text-zinc-600">{f.detail}</td>
                    <td className="tnum py-2 text-right text-zinc-500">{relative(f.at, now)} ago</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </section>
      </div>
    </div>
  );
}
