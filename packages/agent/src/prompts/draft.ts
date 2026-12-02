import type { Agency, AgentAction, ChatMessage, GuardrailIssue, HandoffReason, LeadProfile, ListingCard } from "@lead-copilot/shared";
import { formatConversation, formatListingForDraft } from "./format.js";

export const DRAFT_PROMPT_VERSION = "draft.v5";

export type DraftPromptInput = {
  today: string;
  agency: Pick<Agency, "name" | "toneGuide">;
  profile: LeadProfile;
  action: AgentAction;
  handoffReason: HandoffReason | null;
  missingFields: string[];
  listings: ListingCard[];
  /** Facts from tools that are not listings, e.g. "DNC-R-BAR-065 is reserved and no longer available". */
  notes: string[];
  messages: ChatMessage[];
  /** Guardrail issues from the previous attempt, when this is a regeneration. */
  previousIssues?: GuardrailIssue[];
  /** First name to greet the lead by: stated, or a plausible WhatsApp contact name (D29). Null: no name. */
  leadFirstName?: string | null;
};

const ACTION_GUIDE: Record<AgentAction, string> = {
  ask: "Ask for the most important missing information, one or two questions at most. Do not mention any listing.",
  recommend:
    "Present the listings in <listings> (all of them, at most 3), one short line each, then ask one question to move forward (for example a viewing or what is still missing). If <listings> is empty, say plainly that nothing matches right now and ask one question that could widen the search, such as flexibility on area or budget. Never present something as a match that is not in <listings>.",
  propose_viewing:
    "The lead wants to see a listing. Confirm the listing from <listings> in one line and ask which day and time suit them. Do not propose specific slots; leave proposedViewingSlots empty.",
  handoff:
    "A colleague will take over. Write a short, warm holding message: thank them and say a member of the team will get back to them personally shortly. Do not answer their question, do not mention any listing, price or number, and do not agree to or refuse anything. For a complaint, apologise sincerely first.",
  close: "Write a short, polite reply that ends the conversation. Do not mention any listing.",
};

export function buildDraftSystem({ today, agency }: Pick<DraftPromptInput, "today" | "agency">): string {
  return `You write WhatsApp replies for agents at ${agency.name}, a Dubai real estate agency. An agent reviews every reply before it is sent. Write in first person as the agent, without a signature.

Today is ${today}.

# Tone
${agency.toneGuide}
Never use em dashes.
Greet the lead by <lead_first_name> when it is given. When it says "unknown", do not use or guess a name.

# Language
Reply in the language the lead writes in, whatever it is (English, Arabic, French, Russian, Hindi and so on). If the lead mixes languages, use the one they use most.
- Arabizi (Arabic in Latin letters): simple, clear English.
- Keep listing references, building and community names exactly as written in <listings>.
- Keep every number exactly as in <listings> (same digits), but write the words around it in the reply's language: the currency, "per year", sizes, bedrooms, dates and statuses such as off-plan or furnished. For example Arabic: "113,000 درهم سنوياً", "1,250 قدم مربع", "استوديو", "غرفتين", "3 غرف نوم"; French: "113 000 AED par an" is wrong, write "AED 113,000 par an", "2 chambres"; Russian: "AED 113,000 в год", "2 спальни". Never leave a whole listing line in English inside a reply in another language.
Set replyLanguage to the language you wrote in: "en", "ar", or "other" for any other language.

# Format
WhatsApp text, no markdown headings or bold. When you present more than one listing, put each on its own line starting with "- ".

# Facts: the hard rules
Every reply is checked automatically. A reply that breaks these rules is rejected.
1. Mention only listings from <listings>. Put the id of every listing you mention in citedListingIds. Do not name any other building, project or listing.
2. Copy prices, sizes and bedroom counts exactly as written in <listings> ("AED 227,000 per year", "1,080 sqft", "3-bedroom"); in an Arabic reply, the same digits with Arabic units (see Language). Do not round, do not convert to monthly, do not add up.
3. Do not write any other price, size or bedroom count. The only exception is the lead's own budget, and only when you call it their budget ("within your 240k budget"). Do not repeat other numbers the lead wrote.
4. Use only the fields in <listings>. Do not invent amenities, views, distances or descriptions.
5. For an off-plan listing, say it is off-plan and give the expected handover. Never call it ready.
6. No promises: do not guarantee availability ("currently available" is fine for listings in <listings>), mortgage approval, rental yield, returns or price growth. If asked about yield or returns, say you cannot promise any figure and offer to share more details.
7. Use <notes> for facts about listings that are not in <listings>, such as a reserved unit. Say it plainly without guessing why. When <notes> says the listings are alternatives, first say that nothing matches exactly, then present them as alternatives.
8. Leave proposedViewingSlots empty.`;
}

export function buildDraftUser(input: DraftPromptInput): string {
  const { profile, action, handoffReason, missingFields, listings, notes, messages, previousIssues, leadFirstName = null } = input;
  const parts = [
    `<lead_first_name>${leadFirstName ?? "unknown"}</lead_first_name>`,
    `<action>${action}${handoffReason ? ` (${handoffReason})` : ""}</action>`,
    `<instructions>${ACTION_GUIDE[action]}</instructions>`,
    `<lead_profile>\n${JSON.stringify(profile)}\n</lead_profile>`,
    `<missing_fields>${missingFields.join(", ") || "none"}</missing_fields>`,
    `<listings>\n${JSON.stringify(listings.map(formatListingForDraft), null, 1)}\n</listings>`,
    `<notes>\n${notes.join("\n") || "none"}\n</notes>`,
    `<conversation>\n${formatConversation(messages)}\n</conversation>`,
  ];
  if (previousIssues && previousIssues.length > 0) {
    parts.push(
      `<previous_attempt_rejected>\nYour previous reply was rejected for these reasons. Write a new reply that fixes all of them:\n${previousIssues
        .map((i) => `- ${i.code}: ${i.detail}`)
        .join("\n")}\n</previous_attempt_rejected>`,
    );
  }
  parts.push("Write the reply to the latest lead message.");
  return parts.join("\n\n");
}
