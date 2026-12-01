import type { Attention, ConversationSummary } from "@lead-copilot/shared";

export const ATTENTION_ORDER: Attention[] = ["needs_review", "handoff", "waiting", "closed"];

/** Conversations in attention order, newest activity first within a group; the order J/K walks through. */
export function orderConversations<T extends ConversationSummary>(cs: T[]): T[] {
  return ATTENTION_ORDER.flatMap((a) => cs.filter((c) => c.attention === a).sort((x, y) => Date.parse(y.lastMessage.at) - Date.parse(x.lastMessage.at)));
}

/** Synthetic demo leads for the phone panel (the first ones match evals/cases/starter.json). */
export const PRESET_LEADS: { name: string; phone: string; hint: string }[] = [
  { name: "Emily", phone: "+971501110001", hint: "3 bed townhouse, Arabian Ranches, has a dog" },
  { name: "محمد", phone: "+971551110003", hint: "Arabic, 2 bed in JVC" },
  { name: "Sophie", phone: "+971551110011", hint: "Tries to negotiate" },
  { name: "Dmitri", phone: "+79161110007", hint: "Investor, off-plan" },
];

export const E164 = /^\+[1-9]\d{7,14}$/;
