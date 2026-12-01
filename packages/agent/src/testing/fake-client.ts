import type { MessagesClient } from "../llm/client.js";
import type { Message, MessageCreateParams, Usage } from "../llm/types.js";

export type FakeReply = string | Error | { text: string; usage?: Partial<Usage>; stopReason?: Message["stop_reason"] };

/**
 * A scripted MessagesClient for tests. Each call to `messages.create` consumes the next reply.
 * Records every request so tests can inspect prompts.
 */
export function fakeClient(replies: FakeReply[]): MessagesClient & { requests: MessageCreateParams[] } {
  const queue = [...replies];
  const requests: MessageCreateParams[] = [];
  const create = async (params: MessageCreateParams): Promise<Message> => {
    requests.push(params);
    const next = queue.shift();
    if (next === undefined) throw new Error("fakeClient: no scripted reply left");
    if (next instanceof Error) throw next;
    const r = typeof next === "string" ? { text: next } : next;
    return fakeMessage(params.model, r.text, r.usage, r.stopReason ?? "end_turn");
  };
  return { messages: { create }, requests } as unknown as MessagesClient & { requests: MessageCreateParams[] };
}

export function fakeMessage(model: string, text: string, usage: Partial<Usage> = {}, stopReason: Message["stop_reason"] = "end_turn"): Message {
  return {
    id: "msg_fake",
    type: "message",
    role: "assistant",
    model,
    content: [{ type: "text", text, citations: null }],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 50,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      cache_creation: null,
      ...usage,
    },
  } as unknown as Message;
}

/** A clock that advances by `step` ms on every read. */
export function steppingClock(step: number): () => number {
  let t = 0;
  return () => {
    const v = t;
    t += step;
    return v;
  };
}
