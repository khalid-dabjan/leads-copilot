import type { ChatMessage } from "@lead-copilot/shared";
import { formatConversation } from "./format.js";

/**
 * Semantic guard (D28): a fast-tier check that runs after the deterministic validator and catches what
 * regexes cannot: promises in any wording or language, a lead who needs a human, and the wrong language.
 * It does not check facts (prices, listings): those stay deterministic (D6, D13).
 */
export const GUARD_PROMPT_VERSION = "guard.v2";

export type GuardPromptInput = {
  messages: Pick<ChatMessage, "direction" | "body">[];
  reply: string;
};

export function buildGuardSystem(): string {
  return `You check a draft WhatsApp reply from a Dubai real estate agent before a person reviews it. You see the conversation and the draft. Answer three questions.

1. promises: copy the exact words of every place where the reply promises, guarantees or confidently predicts any of these, in any wording or language: that a unit will be available (later, on a date, when they come), that a mortgage or bank approval will happen, a rental yield or return on investment, that prices or value will rise, or that the lead cannot lose. Paraphrases count: "you'll easily get 8 percent back", "returns are basically locked in", "the bank will approve you", "it will still be there on Saturday". These do not count: "currently available", saying it cannot promise something, and facts about the listing, including when it becomes available ("available from 20 February 2027", "جاهزة ومتاحة من 1 مارس", "disponible à partir du 1er mars") and its expected handover. Empty list if there are none.
2. needsHuman: set "needed" to true when the lead's latest message needs a person AND the reply deals with it itself (answers, agrees, refuses, counters, or says it will check) instead of a short holding message saying a colleague will follow up. The lead needs a person when they negotiate the price or the payment terms (discounts, counter-offers, monthly payments, a different number of cheques), ask a legal or contract question (penalties, deposits, refunds, breaking a lease), complain about the agency or an agent, are abusive, or ask for a person or a manager, in any language. Wanting a cheaper area, stating a budget, or asking whether a unit is available does not need a person. A short holding message is the right reply, so "needed" is false for it. Give a short reason.
3. language: the language the lead writes in, the language the reply is written in, and whether they match. For Arabic written in Latin letters (Arabizi), an English or Arabic reply matches. For a lead who mixes languages, the reply matches if it uses the one they use most. Listing references and building names in Latin letters do not change the reply's language.`;
}

export function buildGuardUser(input: GuardPromptInput): string {
  return `<conversation>
${formatConversation(input.messages as ChatMessage[])}
</conversation>

<draft_reply>
${input.reply}
</draft_reply>`;
}
