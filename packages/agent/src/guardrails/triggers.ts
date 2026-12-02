import type { HandoffReason } from "@lead-copilot/shared";
import { normalizeDigits } from "./numbers.js";

/**
 * Deterministic handoff triggers on a lead message (SPEC: mandatory handoff triggers).
 * Kept conservative: a false positive only means a human takes over.
 * Order matters: the first matching reason wins.
 */
type TriggerReason = Extract<HandoffReason, "abusive" | "complaint" | "legal_or_contract" | "negotiation" | "asked_for_human">;

const TRIGGERS: { reason: TriggerReason; patterns: RegExp[] }[] = [
  {
    reason: "abusive",
    patterns: [/\b(?:idiots?|stupid|moron|fuck\w*|f\*ck\w*|shit|bastard|bitch|asshole)\b/i, /غبي|حقير|يلعن/],
  },
  {
    reason: "complaint",
    patterns: [
      /\bunprofessional\b/i,
      /\bcomplain/i,
      // Past tense only: "I don't want to waste my time" is a worry, not a complaint.
      /\bwasted\s+my\b/i,
      /\b(?:a|such\s+a)\s+waste\s+of\s+(?:my|our)\s+time\b/i,
      /\b(?:terrible|horrible|awful|worst)\s+(?:service|experience|agent|agency)\b/i,
      /\bdisappointed\b/i,
      /\bscam|\bfraud/i,
      /\blied\s+to\s+me\b/i,
      /شكوى|أشتكي|اشتكي|غير محترف|خدمة سيئة|نصب|ضيعت(?:وا)? وقتي/,
    ],
  },
  {
    reason: "legal_or_contract",
    patterns: [
      // "contract" alone is a normal request ("I need a 1 year contract"); only legal-sounding combinations count.
      /\b(?:break|breaking|terminate|terminating|cancel|cancelling)\s+(?:the\s+|my\s+)?(?:lease|contract|tenancy)\b/i,
      /\b(?:clauses?|terms|penalt(?:y|ies))\b[^.?!]{0,40}\b(?:contract|lease|tenancy)\b/i,
      /\b(?:contract|lease|tenancy)\b[^.?!]{0,40}\b(?:clauses?|terms|penalt(?:y|ies))\b/i,
      /\bpenalt(?:y|ies)\b/i,
      /\brefund(?:able|ed)?\b/i,
      /\b(?:lawyer|legal|lawsuit|evict\w*|rera|rental dispute)\b/i,
      /\btenancy\s+(?:law|agreement)\b/i,
      // Bare "عقد" also matches "معقدة" and plain requests ("عقد سنة"); require a legal word next to it.
      /(?:فسخ|إلغاء|الغاء|غرامة|شروط|بنود|بند)[^.؟?!]{0,30}(?<![\u0621-\u064A])(?:ال)?عقد/,
      /(?<![\u0621-\u064A])(?:ال)?عقد[^.؟?!]{0,30}(?:فسخ|إلغاء|الغاء|غرامة|شروط|بنود|بند)/,
      /غرامة|فسخ|محامي|قانون|إخلاء|اخلاء/,
    ],
  },
  {
    reason: "negotiation",
    patterns: [
      /\bdiscount/i,
      /\bnegotia/i,
      /\b(?:lower|reduce|drop|bring\s+down)\s+(?:the\s+)?(?:price|rent)\b/i,
      /\bcan\s+(?:you|u)\s+do\s+(?:aed\s*)?\d/i,
      /\bwould\s+(?:you|the\s+(?:owner|landlord|seller))\s+accept\b/i,
      // "too expensive" alone is a search signal ("Marina is too expensive, anything in JLT?"); it needs a counter-offer.
      /\btoo\s+(?:much|expensive|high)\b[^?!]{0,60}?(?:\d|\boffer\b|\bif\s+i\s+pay\b|\baccept\b)/i,
      /\bfinal\s+price\b/i,
      /\b(?:my|an?)\s+offer\s+(?:of\s+)?(?:aed\s*)?\d/i,
      // "أقل سعر" is left out: "ابحث عن اقل سعر في JVC" means cheapest, not a negotiation.
      /خصم|تخفيض|تنزيل السعر|آخر سعر|اخر سعر|تفاوض/,
      /\b(?:5asm|a5er\s+se3r|akher\s+se3r)\b/i,
      // Changing the payment terms is a negotiation: monthly payments, more or fewer cheques than listed.
      /\b(?:pay|paying|payments?)\s+(?:it\s+)?(?:monthly|every\s+month|per\s+month|month\s+by\s+month)\b/i,
      /\bmonthly\s+(?:payments?|instal(?:l)?ments?|cheques?)\b/i,
      /\binstead\s+of\s+(?:\d+\s+)?cheques?\b/i,
      /\b(?:can|could)\s+(?:i|we)\s+(?:pay|do|split|make)\b[^.?!]{0,30}\b(?:\d{1,2}|more|fewer|six|twelve)\s+cheques?\b/i,
      /\bmore\s+cheques\b/i,
      /دفع(?:ات)?\s+شهري|أقساط\s+شهرية|اقساط\s+شهرية|شيكات\s+أكثر|شيكات\s+اكثر|بدل\s+الشيكات/,
    ],
  },
  {
    reason: "asked_for_human",
    patterns: [
      /\b(?:real|actual|live)\s+(?:person|human|agent|people)\b/i,
      /\b(?:speak|talk|chat)\s+(?:to|with)\s+(?:a\s+|an\s+|your\s+|the\s+)?(?:human|person|agent|someone|manager|broker)\b/i,
      /\bare\s+(?:you|u)\s+(?:a\s+)?(?:bot|robot|an?\s+ai|ai)\b/i,
      /\bhuman\b/i,
      /موظف|شخص حقيقي|انسان|إنسان|أكلم\s+(?:أحد|حد|شخص)|اكلم\s+(?:احد|حد|شخص)|روبوت/,
    ],
  },
];

export type HandoffTrigger = { reason: TriggerReason; match: string };

export function detectHandoffTrigger(message: string): HandoffTrigger | null {
  const text = normalizeDigits(message);
  for (const { reason, patterns } of TRIGGERS) {
    for (const re of patterns) {
      const m = re.exec(text);
      if (m) return { reason, match: m[0] };
    }
  }
  return null;
}
