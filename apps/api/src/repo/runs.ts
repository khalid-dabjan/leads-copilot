import { RunLog } from "@lead-copilot/shared";
import type { Q } from "../db.js";

/** Persist RunLogs in call order (clock_timestamp keeps the order inside one transaction). */
export async function insertRunLogs(sql: Q, logs: RunLog[]): Promise<void> {
  for (const l of logs) {
    await sql`
      INSERT INTO agent_runs (run_id, conversation_id, step, model, prompt_version, input_tokens, output_tokens, cost_usd, latency_ms, outcome, meta, created_at)
      VALUES (${l.runId}, ${l.conversationId}, ${l.step}, ${l.model}, ${l.promptVersion}, ${l.inputTokens}, ${l.outputTokens},
              ${l.costUsd}, ${l.latencyMs}, ${l.outcome}, ${sql.json(l.meta as never)}, clock_timestamp())`;
  }
}

export async function runsForRun(sql: Q, runId: string): Promise<RunLog[]> {
  const rows = await sql<Record<string, unknown>[]>`
    SELECT run_id AS "runId", conversation_id AS "conversationId", step, model, prompt_version AS "promptVersion",
           input_tokens AS "inputTokens", output_tokens AS "outputTokens", cost_usd::float8 AS "costUsd",
           latency_ms AS "latencyMs", outcome, meta
    FROM agent_runs WHERE run_id = ${runId} ORDER BY created_at, id`;
  return rows.map((r) => RunLog.parse(r));
}
