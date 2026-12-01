import type Anthropic from "@anthropic-ai/sdk";

/** SDK types re-exported so the rest of the agent never imports the SDK directly. */
export type Message = Anthropic.Message;
export type MessageParam = Anthropic.MessageParam;
export type MessageCreateParams = Anthropic.MessageCreateParamsNonStreaming;
export type Usage = Anthropic.Usage;
export type OutputConfig = Anthropic.OutputConfig;
