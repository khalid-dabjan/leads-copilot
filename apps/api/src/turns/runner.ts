import { runTurn, missingFields, type TurnDeps, type TurnOutput } from "@lead-copilot/agent";
import type { Agency, LeadProfile } from "@lead-copilot/shared";
import type { Db } from "../db.js";
import type { EventBus } from "../events.js";
import { conversationsAwaitingTurn, getConversation, touchConversation } from "../repo/conversations.js";
import { insertDraft, supersedePending, type TurnRecord } from "../repo/drafts.js";
import { listMessages, toChatMessages } from "../repo/messages.js";
import { getProfile, saveProfile } from "../repo/profiles.js";
import { insertRunLogs } from "../repo/runs.js";

export type RunnerDeps = {
  sql: Db;
  bus: EventBus;
  agencyId: string;
  agency: Pick<Agency, "name" | "toneGuide">;
  turn: TurnDeps;
  /** Today's date for relative dates in lead messages (Dubai time). Injected for tests. */
  today?: () => string;
  /** Injected for tests (crash simulation); defaults to the agent's runTurn. */
  runTurn?: typeof runTurn;
  /** Checked before each turn: false skips the model calls (the daily budget, D23). */
  canRun?: () => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** At most one turn per conversation per this many ms; messages in between coalesce (D23). */
  minTurnIntervalMs?: number;
};

/** One turn per conversation every 3 s at most: a burst of messages becomes one turn. */
export const MIN_TURN_INTERVAL_MS = 3000;

export type TurnRunner = {
  /** Run a turn for this conversation now, or once more after the one already running. */
  enqueue(conversationId: string): void;
  isRunning(conversationId: string): boolean;
  /** Resolves when no turn is running (tests, shutdown). */
  idle(): Promise<void>;
  /** Startup recovery: enqueue every conversation whose latest lead message has no draft after it. */
  recover(): Promise<string[]>;
};

export const dubaiToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" });

/**
 * One turn per conversation at a time (D22).
 * - Messages that arrive while a turn runs trigger exactly one follow-up turn, which sees all of them.
 * - A pending draft that nobody decided on is superseded when the next turn's draft lands.
 * - A Postgres advisory lock guards against a second API instance running the same conversation.
 * - Everything a turn produces (profile, draft, RunLogs) is saved in one transaction: a crash leaves
 *   either all of it or none, and recover() re-runs the turns that left none.
 */
export function createTurnRunner(d: RunnerDeps): TurnRunner {
  const running = new Map<string, Promise<void>>();
  const again = new Set<string>();
  const lastStart = new Map<string, number>();
  const interval = d.minTurnIntervalMs ?? MIN_TURN_INTERVAL_MS;
  const today = d.today ?? dubaiToday;
  const run = d.runTurn ?? runTurn;

  async function loop(id: string): Promise<void> {
    try {
      do {
        const wait = (lastStart.get(id) ?? 0) + interval - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        // Cleared after the wait: messages that arrived during it are part of this turn, not another one.
        again.delete(id);
        lastStart.set(id, Date.now());
        await withLock(id, () => turnOnce(id));
      } while (again.has(id));
    } catch (err) {
      console.error(`turn for ${id} failed:`, err);
    } finally {
      running.delete(id);
      d.bus.emit({ type: "conversation.updated", conversationId: id });
    }
  }

  async function withLock(id: string, fn: () => Promise<void>): Promise<void> {
    const conn = await d.sql.reserve();
    try {
      const [row] = await conn<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(hashtextextended(${id}, 0)) AS locked`;
      if (!row?.locked) return; // another instance is running this conversation
      try {
        await fn();
      } finally {
        await conn`SELECT pg_advisory_unlock(hashtextextended(${id}, 0))`;
      }
    } finally {
      conn.release();
    }
  }

  async function turnOnce(id: string): Promise<void> {
    const [messages, before, conversation] = await Promise.all([listMessages(d.sql, id), getProfile(d.sql, id), getConversation(d.sql, id)]);
    const lastInbound = messages.findLast((m) => m.direction === "inbound");
    if (!lastInbound) return;
    d.bus.emit({ type: "turn.started", conversationId: id });

    let out: TurnOutput | null = null;
    let error: string | null = null;
    const gate = d.canRun ? await d.canRun() : ({ ok: true } as const);
    if (!gate.ok) {
      error = gate.reason;
    } else {
      try {
        out = await run(d.turn, { conversationId: id, today: today(), agency: d.agency, profile: before, messages: toChatMessages(messages), contactName: conversation?.leadName ?? null });
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        console.error(`runTurn for ${id} threw:`, err);
      }
    }

    const profile = out?.turn.profile ?? before;
    const record: TurnRecord = {
      extraction: out?.extraction ?? null,
      search: out?.search ?? null,
      listings: out?.listings ?? [],
      notes: out?.notes ?? [],
      profileChanged: changedFields(before, profile),
      missingFields: out?.extraction?.missingFields ?? (profile.intent === "unknown" ? ["intent"] : missingFields(profile)),
      regeneratedAfter: (out?.runs ?? []).filter((r) => r.outcome === "guardrail_fail").flatMap((r) => (Array.isArray(r.meta["issues"]) ? r.meta["issues"].map(String) : [])),
      error,
    };

    const { draftId, superseded } = await d.sql.begin(async (tx) => {
      if (out) await saveProfile(tx, id, profile);
      const superseded = await supersedePending(tx, id);
      const draftId = await insertDraft(tx, {
        conversationId: id,
        runId: out?.turn.runId ?? crypto.randomUUID(),
        action: out?.turn.action ?? "handoff",
        handoffReason: out ? out.turn.handoffReason : "low_confidence",
        body: out?.turn.draft?.reply ?? null,
        replyLanguage: out?.turn.draft?.replyLanguage ?? null,
        citedListingIds: out?.turn.draft?.citedListingIds ?? [],
        guardrails: out?.turn.guardrails ?? { passed: false, issues: [], attempts: 1 },
        status: out?.turn.action === "close" ? "closed" : "pending",
        turn: record,
        inboundMessageId: lastInbound.id,
        timeToDraftMs: Math.max(0, Date.now() - lastInbound.createdAt.getTime()),
        costUsd: (out?.runs ?? []).reduce((n, r) => n + r.costUsd, 0),
      });
      await insertRunLogs(tx, out?.runs ?? []);
      await touchConversation(tx, id, profile.name);
      return { draftId, superseded };
    });

    for (const s of superseded) d.bus.emit({ type: "draft.updated", conversationId: id, draftId: s });
    d.bus.emit({ type: "draft.updated", conversationId: id, draftId });
    if (out) d.bus.emit({ type: "profile.updated", conversationId: id });
    d.bus.emit({ type: "turn.finished", conversationId: id, draftId });
  }

  const runner: TurnRunner = {
    enqueue(id) {
      if (running.has(id)) {
        again.add(id);
        return;
      }
      running.set(id, loop(id));
    },
    isRunning: (id) => running.has(id),
    async idle() {
      while (running.size > 0) await Promise.all([...running.values()]);
    },
    async recover() {
      const ids = await conversationsAwaitingTurn(d.sql, d.agencyId);
      for (const id of ids) if (!running.has(id)) runner.enqueue(id);
      return ids;
    },
  };
  return runner;
}

/** Profile fields whose value changed in this turn (what the console highlights). */
export function changedFields(before: LeadProfile, after: LeadProfile): string[] {
  return (Object.keys(after) as (keyof LeadProfile)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}
