import { GuardResult, type AgentAction, type ChatMessage, type GuardrailIssue } from "@lead-copilot/shared";
import { callStructured, modelFor, type LlmConfig, type LoggedClient, type StepResult } from "./llm/index.js";
import { GUARD_PROMPT_VERSION, buildGuardSystem, buildGuardUser } from "./prompts/guard.js";

/** Prefix on issue details from the semantic guard, so reports can tell it from the deterministic validator. */
export const GUARD_DETAIL_PREFIX = "semantic guard: ";

export type GuardInput = { runId: string; conversationId: string | null; attempt: number; messages: ChatMessage[]; reply: string };

/** Fast tier, step "guard" (D28). */
export async function semanticGuard(llm: LoggedClient, config: LlmConfig, input: GuardInput): Promise<StepResult<GuardResult>> {
  return callStructured(
    llm,
    {
      model: modelFor(config, "fast"),
      max_tokens: 600,
      system: buildGuardSystem(),
      messages: [{ role: "user", content: buildGuardUser({ messages: input.messages.slice(-6), reply: input.reply }) }],
    },
    GuardResult,
    { runId: input.runId, conversationId: input.conversationId, step: "guard", promptVersion: GUARD_PROMPT_VERSION, meta: { draftAttempt: input.attempt } },
  );
}

/** Every finding is a guardrail issue. A lead who needs a person is only an issue when the turn is not already a handoff. */
export function guardIssues(result: GuardResult, action: AgentAction): GuardrailIssue[] {
  const issues: GuardrailIssue[] = [];
  for (const p of result.promises) issues.push({ code: "promise_made", detail: `${GUARD_DETAIL_PREFIX}the reply promises "${p}"` });
  if (result.needsHuman.needed && action !== "handoff") {
    issues.push({ code: "missed_handoff", detail: `${GUARD_DETAIL_PREFIX}the lead needs a person (${result.needsHuman.reason}); write a short holding message instead` });
  }
  if (!result.language.matches) {
    issues.push({ code: "language_mismatch", detail: `${GUARD_DETAIL_PREFIX}the lead writes in ${result.language.lead} but the reply is in ${result.language.reply}` });
  }
  return issues;
}
