import { z } from "zod";

/**
 * LLM provider configuration. The rest of the codebase asks for a model *tier*
 * ("fast" | "smart" | "judge") and never sees provider-specific model IDs.
 * "judge" grades drafts in evals; it is a different model from "smart" so no model grades its own drafts (D26).
 */

export const LlmProvider = z.enum(["anthropic", "bedrock"]);
export type LlmProvider = z.infer<typeof LlmProvider>;

export const MODEL_TIERS = ["fast", "smart", "judge"] as const;
export type ModelTier = (typeof MODEL_TIERS)[number];

export type LlmConfig =
  | { provider: "anthropic"; models: Record<ModelTier, string>; apiKey: string }
  | { provider: "bedrock"; models: Record<ModelTier, string>; region: string; profile: string | null };

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const Env = z.object({
  LLM_PROVIDER: optional.pipe(LlmProvider.optional()),
  ANTHROPIC_API_KEY: optional,
  ANTHROPIC_MODEL_FAST: optional,
  ANTHROPIC_MODEL_SMART: optional,
  ANTHROPIC_MODEL_JUDGE: optional,
  AWS_REGION: optional,
  AWS_PROFILE: optional,
  BEDROCK_MODEL_FAST: optional,
  BEDROCK_MODEL_SMART: optional,
  BEDROCK_MODEL_JUDGE: optional,
});

export const DEFAULT_MODELS: Record<LlmProvider, Record<ModelTier, string>> = {
  anthropic: { fast: "claude-haiku-5-5", smart: "claude-sonnet-5-5", judge: "claude-opus-5-5" },
  bedrock: { fast: "anthropic.claude-haiku-5-5", smart: "anthropic.claude-sonnet-5-5", judge: "anthropic.claude-opus-5-5" },
};

export class LlmConfigError extends Error {
  override name = "LlmConfigError";
}

/**
 * Build the LLM config from environment variables.
 * `override` lets scripts and tests force a provider without touching the environment.
 */
export function loadLlmConfig(
  env: Record<string, string | undefined> = process.env,
  override: { provider?: LlmProvider } = {},
): LlmConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new LlmConfigError(`Invalid LLM environment: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  const e = parsed.data;
  const provider = override.provider ?? e.LLM_PROVIDER ?? "anthropic";

  if (provider === "anthropic") {
    const models = {
      fast: e.ANTHROPIC_MODEL_FAST ?? DEFAULT_MODELS.anthropic.fast,
      smart: e.ANTHROPIC_MODEL_SMART ?? DEFAULT_MODELS.anthropic.smart,
      judge: e.ANTHROPIC_MODEL_JUDGE ?? DEFAULT_MODELS.anthropic.judge,
    };
    assertModelIds(provider, models);
    assertJudgeDiffers(models);
    if (!e.ANTHROPIC_API_KEY) {
      throw new LlmConfigError("LLM_PROVIDER=anthropic needs ANTHROPIC_API_KEY in .env");
    }
    return { provider, models, apiKey: e.ANTHROPIC_API_KEY };
  }

  const models = {
    fast: e.BEDROCK_MODEL_FAST ?? DEFAULT_MODELS.bedrock.fast,
    smart: e.BEDROCK_MODEL_SMART ?? DEFAULT_MODELS.bedrock.smart,
    judge: e.BEDROCK_MODEL_JUDGE ?? DEFAULT_MODELS.bedrock.judge,
  };
  assertModelIds(provider, models);
  assertJudgeDiffers(models);
  return { provider, models, region: e.AWS_REGION ?? "eu-west-1", profile: e.AWS_PROFILE ?? null };
}

/** Catch the most common misconfiguration: a model ID meant for the other provider. */
function assertModelIds(provider: LlmProvider, models: Record<ModelTier, string>): void {
  for (const tier of MODEL_TIERS) {
    const id = models[tier];
    const looksBedrock = id.startsWith("anthropic.");
    if (provider === "bedrock" && !looksBedrock) {
      throw new LlmConfigError(`Bedrock model IDs start with "anthropic." (${tier} tier is "${id}")`);
    }
    if (provider === "anthropic" && looksBedrock) {
      throw new LlmConfigError(`"${id}" is a Bedrock model ID; the Anthropic API uses IDs like "claude-haiku-5-5" (${tier} tier)`);
    }
  }
}

/** The judge must not be the model that drafts (D26). */
function assertJudgeDiffers(models: Record<ModelTier, string>): void {
  if (models.judge === models.smart) {
    throw new LlmConfigError(`The judge tier must be a different model from the smart tier (both are "${models.smart}"): no model grades its own drafts`);
  }
}

export function modelFor(config: LlmConfig, tier: ModelTier): string {
  return config.models[tier];
}
