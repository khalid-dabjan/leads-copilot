import { DraftResult } from "@lead-copilot/shared";
import { callStructured, modelFor, type LlmConfig, type LoggedClient, type StepResult } from "./llm/index.js";
import { DRAFT_PROMPT_VERSION, buildDraftSystem, buildDraftUser, type DraftPromptInput } from "./prompts/draft.js";

/** How many recent messages the drafter sees. */
export const DRAFT_WINDOW = 6;
/** The drafter sees at most this many listings (ARCHITECTURE: cost and context control). */
export const DRAFT_MAX_LISTINGS = 3;

export type DraftInput = Omit<DraftPromptInput, "messages" | "listings"> & {
  runId: string;
  conversationId: string | null;
  /** Regeneration number, 1 for the first draft. Logged in RunLog.meta. */
  draftAttempt?: number;
  messages: DraftPromptInput["messages"];
  listings: DraftPromptInput["listings"];
};

/** Smart tier: profile + action + listings to a reply with cited listing ids. */
export async function draft(llm: LoggedClient, config: LlmConfig, input: DraftInput): Promise<StepResult<DraftResult>> {
  const { runId, conversationId, draftAttempt = 1, ...prompt } = input;
  return callStructured(
    llm,
    {
      model: modelFor(config, "smart"),
      max_tokens: 1500,
      system: buildDraftSystem({ today: prompt.today, agency: prompt.agency }),
      messages: [
        {
          role: "user",
          content: buildDraftUser({
            ...prompt,
            listings: prompt.listings.slice(0, DRAFT_MAX_LISTINGS),
            messages: prompt.messages.slice(-DRAFT_WINDOW),
          }),
        },
      ],
    },
    DraftResult,
    { runId, conversationId, step: "draft", promptVersion: DRAFT_PROMPT_VERSION, meta: { draftAttempt } },
  );
}
