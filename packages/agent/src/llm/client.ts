import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import type { LlmConfig } from "./config.js";

/**
 * The only surface the agent uses. Both providers implement the same Messages API,
 * so code written against this type runs unchanged on either.
 *
 * Keep to features both providers support: Messages, tool use, structured outputs,
 * prompt caching, thinking. Bedrock has no Files API, server-side tools, MCP connector,
 * Agent Skills or Message Batches.
 */
export type MessagesClient = Pick<Anthropic, "messages">;

export function createMessagesClient(config: LlmConfig): MessagesClient {
  switch (config.provider) {
    case "anthropic":
      return new Anthropic({ apiKey: config.apiKey });
    case "bedrock":
      return new AnthropicBedrockMantle({
        awsRegion: config.region,
        ...(config.profile ? { awsProfile: config.profile } : {}),
      });
  }
}
