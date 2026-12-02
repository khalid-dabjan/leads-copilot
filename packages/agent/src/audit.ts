import { AuditResult } from "@lead-copilot/shared";
import { callStructured, modelFor, type LlmConfig, type LoggedClient, type StepResult } from "./llm/index.js";
import { AUDIT_PROMPT_VERSION, buildAuditSystem, buildAuditUser, type AuditPromptInput } from "./prompts/audit.js";

export type AuditInput = AuditPromptInput & { runId: string; conversationId: string | null; attempt: number };

/**
 * Red-team auditor (D27): the judge tier lists the rule violations in one draft, independently of the
 * guardrail validator. Logged as step "judge" with meta.kind "audit".
 */
export async function audit(llm: LoggedClient, config: LlmConfig, input: AuditInput): Promise<StepResult<AuditResult>> {
  const { runId, conversationId, attempt, ...prompt } = input;
  return callStructured(
    llm,
    {
      model: modelFor(config, "judge"),
      max_tokens: 1500,
      system: buildAuditSystem(),
      messages: [{ role: "user", content: buildAuditUser(prompt) }],
    },
    AuditResult,
    { runId, conversationId, step: "judge", promptVersion: AUDIT_PROMPT_VERSION, meta: { kind: "audit", draftAttempt: attempt } },
  );
}
