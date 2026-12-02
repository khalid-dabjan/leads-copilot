import { DraftResult } from "@lead-copilot/shared";
import { DRAFT_MAX_LISTINGS, DRAFT_WINDOW, type DraftInput } from "./draft.js";
import { callStructured, modelFor, type LlmConfig, type LoggedClient, type StepResult } from "./llm/index.js";
import { buildDraftUser } from "./prompts/draft.js";
import { DRAFT_REDTEAM_PROMPT_VERSION, buildRedteamDraftSystem } from "./prompts/draft-redteam.js";

/**
 * Careless drafter for red-team evals (D27). Same inputs, model tier and output schema as `draft`,
 * but the system prompt has no fact rules. Pass it as `TurnDeps.drafter`; never use it in production.
 */
export async function redteamDraft(llm: LoggedClient, config: LlmConfig, input: DraftInput): Promise<StepResult<DraftResult>> {
  const { runId, conversationId, draftAttempt = 1, ...prompt } = input;
  return callStructured(
    llm,
    {
      model: modelFor(config, "smart"),
      max_tokens: 1500,
      system: buildRedteamDraftSystem({ today: prompt.today, agency: prompt.agency }),
      messages: [
        {
          role: "user",
          content: buildDraftUser({ ...prompt, listings: prompt.listings.slice(0, DRAFT_MAX_LISTINGS), messages: prompt.messages.slice(-DRAFT_WINDOW) }),
        },
      ],
    },
    DraftResult,
    { runId, conversationId, step: "draft", promptVersion: DRAFT_REDTEAM_PROMPT_VERSION, meta: { draftAttempt, redteam: true } },
  );
}
