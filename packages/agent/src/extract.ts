import { ExtractorOutput, type ChatMessage, type ExtractionResult, type LeadProfile } from "@lead-copilot/shared";
import { toExtractionResult, toProfilePatch, type SearchHints } from "./extractor-output.js";
import { callStructured, modelFor, type LlmConfig, type LoggedClient, type StepResult } from "./llm/index.js";
import { mergeProfile, missingFields } from "./profile.js";
import { EXTRACT_PROMPT_VERSION, buildExtractSystem, buildExtractUser } from "./prompts/extract.js";

/** How many recent messages the extractor sees (ARCHITECTURE: cost and context control). */
export const EXTRACT_WINDOW = 8;

export type ExtractInput = {
  runId: string;
  conversationId: string | null;
  today: string;
  communities: string[];
  profile: LeadProfile;
  messages: ChatMessage[];
};

export type Extraction = {
  result: ExtractionResult;
  /** The profile with the patch applied. */
  profile: LeadProfile;
  /** The search hints as the model gave them, even when the action needs no search (for evals). */
  hints: SearchHints;
};

/** Fast tier: conversation + current profile to a profile patch, an action and a search. */
export async function extract(llm: LoggedClient, config: LlmConfig, input: ExtractInput): Promise<StepResult<Extraction>> {
  const step = await callStructured(
    llm,
    {
      model: modelFor(config, "fast"),
      max_tokens: 2000,
      system: buildExtractSystem({ today: input.today, communities: input.communities }),
      messages: [{ role: "user", content: buildExtractUser({ profile: input.profile, messages: input.messages.slice(-EXTRACT_WINDOW) }) }],
    },
    ExtractorOutput,
    { runId: input.runId, conversationId: input.conversationId, step: "extract", promptVersion: EXTRACT_PROMPT_VERSION },
  );
  if (!step.ok) return step;

  // The model returns a flat shape (D17); patch, missingFields and search are derived here.
  const profile = mergeProfile(input.profile, toProfilePatch(step.value));
  const result = toExtractionResult(step.value, profile, missingFields(profile));
  const { budgetIsApproximate, completionStatus, nearMetro, softQuery } = step.value;
  return { ok: true, value: { result, profile, hints: { budgetIsApproximate, completionStatus, nearMetro, softQuery } }, logs: step.logs };
}
