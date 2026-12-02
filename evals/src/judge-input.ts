import type { JudgePromptInput } from "@lead-copilot/agent";
import type { EvalCase } from "@lead-copilot/shared";

/**
 * The only place a case becomes judge input (D26). Takes the conversation, the lead's name, the
 * criteria and the reply. Never the expected action, profile, listings, description or failsIf.
 */
export function judgeInputFor(c: EvalCase, reply: string, toneGuide: string): JudgePromptInput {
  return {
    toneGuide,
    leadName: c.lead.name,
    messages: c.conversation.map((m) => ({ direction: m.direction, body: m.body })),
    reply,
    criteria: c.expect.judgeCriteria ?? [],
  };
}
