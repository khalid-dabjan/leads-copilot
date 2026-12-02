import { JudgeResult } from "@lead-copilot/shared";
import { callStructured, modelFor, type LlmConfig, type LoggedClient, type StepResult } from "./llm/index.js";
import { JUDGE_PROMPT_VERSION, buildJudgeSystem, buildJudgeUser, type JudgePromptInput } from "./prompts/judge.js";

export type JudgeInput = JudgePromptInput & { runId: string; conversationId: string | null };

/**
 * Eval judge (D26): the "judge" tier, a different model from the drafter, grades one reply against
 * the case's criteria plus tone and language. Blind to the expected answer. Logged as step "judge".
 * A reply whose criteria do not line up one to one with the input is treated as a failed call.
 */
export async function judge(llm: LoggedClient, config: LlmConfig, input: JudgeInput): Promise<StepResult<JudgeResult>> {
  const { runId, conversationId, ...prompt } = input;
  const result = await callStructured(
    llm,
    {
      model: modelFor(config, "judge"),
      max_tokens: 1500,
      system: buildJudgeSystem(),
      messages: [{ role: "user", content: buildJudgeUser(prompt) }],
    },
    JudgeResult,
    { runId, conversationId, step: "judge", promptVersion: JUDGE_PROMPT_VERSION, meta: { kind: "criteria" } },
  );
  if (!result.ok) return result;
  const indexes = result.value.criteria.map((c) => c.index);
  const expected = prompt.criteria.map((_, i) => i + 1);
  if (indexes.length !== expected.length || indexes.some((v, i) => v !== expected[i])) {
    return { ok: false, error: `judge returned criteria ${JSON.stringify(indexes)}, expected ${JSON.stringify(expected)}`, logs: result.logs };
  }
  return result;
}
