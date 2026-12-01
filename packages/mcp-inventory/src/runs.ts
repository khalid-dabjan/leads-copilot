import type { RunLog } from "@lead-copilot/shared";
import type { Db } from "./db.js";

/** Persist RunLogs to agent_runs (the caller's job, never the agent's). */
export async function insertRunLogs(sql: Db, logs: RunLog[]): Promise<void> {
  for (const l of logs) {
    await sql`
      INSERT INTO agent_runs (run_id, conversation_id, step, model, prompt_version, input_tokens, output_tokens, cost_usd, latency_ms, outcome, meta)
      VALUES (${l.runId}, ${l.conversationId}, ${l.step}, ${l.model}, ${l.promptVersion}, ${l.inputTokens}, ${l.outputTokens},
              ${l.costUsd}, ${l.latencyMs}, ${l.outcome}, ${sql.json(l.meta as Parameters<typeof sql.json>[0])})`;
  }
}
