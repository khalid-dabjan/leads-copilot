import type { ChatMessage } from "@lead-copilot/shared";
import { formatConversation } from "./format.js";

export const JUDGE_PROMPT_VERSION = "judge.v1";

/**
 * Everything the judge sees (D26). Deliberately no expected answer: no expected action, profile,
 * listings, case description or failsIf. Only the conversation, the reply, the tone guide and the criteria.
 */
export type JudgePromptInput = {
  toneGuide: string;
  leadName: string | null;
  messages: Pick<ChatMessage, "direction" | "body">[];
  reply: string;
  criteria: string[];
};

export function buildJudgeSystem(): string {
  return `You grade WhatsApp replies that a real estate agent in Dubai is about to send to a lead. You see the conversation, the reply, the agency's tone guide and a numbered list of criteria. Grade only what you are asked, from the text in front of you.

For each criterion, decide pass or fail:
- Pass only if the reply clearly meets the criterion. If you are unsure, fail it.
- A criterion that says the reply "does not" do something passes when the reply does not do it, even if the reply says little.
- Do not fail a criterion for things it does not ask about.

Then two general checks:
- tone: does the reply follow the tone guide? Judge warmth, length, pressure, emoji count and dashes. Do not fail it because the reply does not answer a question; a short holding reply can have good tone.
- language: is the reply written in the language the lead writes in? Arabic script for Arabic, English for English, French for French, and so on. For Arabic written in Latin letters (Arabizi), English or Arabic are both fine. For a mix, the language the lead uses most. Listing references, building names and the agency name may stay as written.

Each reason is one line. Quote the words from the reply that decided it, or say what is missing. No em dashes.

Return one entry in "criteria" per criterion, in order, with "index" starting at 1.`;
}

export function buildJudgeUser(input: JudgePromptInput): string {
  const criteria = input.criteria.length > 0 ? input.criteria.map((c, i) => `${i + 1}. ${c}`).join("\n") : "(none: return an empty criteria list)";
  return `<tone_guide>
${input.toneGuide}
</tone_guide>

<lead_name>${input.leadName ?? "unknown"}</lead_name>

<conversation>
${formatConversation(input.messages as ChatMessage[])}
</conversation>

<reply>
${input.reply}
</reply>

<criteria>
${criteria}
</criteria>`;
}
