import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import { describe, expect, it } from "vitest";
import { createMessagesClient } from "./client.js";
import { DEFAULT_MODELS, LlmConfigError, loadLlmConfig, modelFor } from "./config.js";

const anthropicEnv = { ANTHROPIC_API_KEY: "sk-test" };

describe("loadLlmConfig", () => {
  it("defaults to the Anthropic API with default model IDs", () => {
    const config = loadLlmConfig(anthropicEnv);
    expect(config.provider).toBe("anthropic");
    expect(config.models).toEqual(DEFAULT_MODELS.anthropic);
  });

  it("treats an empty LLM_PROVIDER as unset", () => {
    expect(loadLlmConfig({ ...anthropicEnv, LLM_PROVIDER: "" }).provider).toBe("anthropic");
  });

  it("switches to Bedrock with Bedrock model IDs, region and profile", () => {
    const config = loadLlmConfig({ LLM_PROVIDER: "bedrock", AWS_REGION: "us-east-1", AWS_PROFILE: "lead-copilot" });
    expect(config).toEqual({
      provider: "bedrock",
      models: DEFAULT_MODELS.bedrock,
      region: "us-east-1",
      profile: "lead-copilot",
    });
  });

  it("lets a caller force a provider regardless of LLM_PROVIDER", () => {
    expect(loadLlmConfig({ ...anthropicEnv, LLM_PROVIDER: "anthropic" }, { provider: "bedrock" }).provider).toBe("bedrock");
  });

  it("resolves tiers to the configured model IDs", () => {
    const config = loadLlmConfig({ ...anthropicEnv, ANTHROPIC_MODEL_FAST: "claude-haiku-4-5" });
    expect(modelFor(config, "fast")).toBe("claude-haiku-4-5");
    expect(modelFor(config, "smart")).toBe(DEFAULT_MODELS.anthropic.smart);
  });

  it("has a judge tier that defaults to a different model from the drafter", () => {
    for (const provider of ["anthropic", "bedrock"] as const) {
      const config = loadLlmConfig(anthropicEnv, { provider });
      expect(modelFor(config, "judge")).toBe(DEFAULT_MODELS[provider].judge);
      expect(modelFor(config, "judge")).not.toBe(modelFor(config, "smart"));
    }
    expect(DEFAULT_MODELS.anthropic.judge).toBe("claude-opus-5-5");
    expect(DEFAULT_MODELS.bedrock.judge).toBe("anthropic.claude-opus-5-5");
  });

  it("reads the judge model from ANTHROPIC_MODEL_JUDGE and BEDROCK_MODEL_JUDGE", () => {
    expect(modelFor(loadLlmConfig({ ...anthropicEnv, ANTHROPIC_MODEL_JUDGE: "claude-sonnet-5" }), "judge")).toBe("claude-sonnet-5");
    expect(modelFor(loadLlmConfig({ LLM_PROVIDER: "bedrock", BEDROCK_MODEL_JUDGE: "anthropic.claude-sonnet-5" }), "judge")).toBe("anthropic.claude-sonnet-5");
  });

  it("refuses a judge that is the same model as the drafter", () => {
    expect(() => loadLlmConfig({ ...anthropicEnv, ANTHROPIC_MODEL_JUDGE: "claude-sonnet-5-5" })).toThrow(/different model/);
    expect(() => loadLlmConfig({ LLM_PROVIDER: "bedrock", BEDROCK_MODEL_JUDGE: "anthropic.claude-sonnet-5-5" })).toThrow(/different model/);
  });

  it("rejects a Bedrock judge ID on the Anthropic provider", () => {
    expect(() => loadLlmConfig({ ...anthropicEnv, ANTHROPIC_MODEL_JUDGE: "anthropic.claude-opus-5-5" })).toThrow(/Bedrock model ID/);
  });

  it("requires an API key for the Anthropic provider", () => {
    expect(() => loadLlmConfig({})).toThrow(LlmConfigError);
  });

  it("rejects a Bedrock model ID on the Anthropic provider", () => {
    expect(() => loadLlmConfig({ ...anthropicEnv, ANTHROPIC_MODEL_FAST: "anthropic.claude-haiku-5-5" })).toThrow(/Bedrock model ID/);
  });

  it("rejects an Anthropic model ID on the Bedrock provider", () => {
    expect(() => loadLlmConfig({ LLM_PROVIDER: "bedrock", BEDROCK_MODEL_SMART: "claude-sonnet-5-5" })).toThrow(/start with "anthropic\."/);
  });

  it("rejects an unknown provider", () => {
    expect(() => loadLlmConfig({ LLM_PROVIDER: "openai" })).toThrow(LlmConfigError);
  });
});

describe("createMessagesClient", () => {
  it("builds the Anthropic client for the anthropic provider", () => {
    const client = createMessagesClient(loadLlmConfig(anthropicEnv));
    expect(client).toBeInstanceOf(Anthropic);
    expect(typeof client.messages.create).toBe("function");
  });

  it("builds the Bedrock Mantle client for the bedrock provider", () => {
    const client = createMessagesClient(loadLlmConfig({ LLM_PROVIDER: "bedrock", AWS_REGION: "eu-west-1" }));
    expect(client).toBeInstanceOf(AnthropicBedrockMantle);
    expect(typeof client.messages.create).toBe("function");
  });
});
