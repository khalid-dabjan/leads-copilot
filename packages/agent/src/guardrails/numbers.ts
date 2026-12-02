/**
 * Finds listing facts (prices, sizes, bedroom counts) in free text, in English and Arabic.
 * Numbers that are not listing facts (dates, times, phone numbers, quarters, cheque counts,
 * listing references, street numbers) are masked out before scanning.
 */

export type FactKind = "price" | "size" | "bedrooms";

export type FactMention = {
  kind: FactKind;
  value: number;
  /** A mention matches a listing value v when |v - value| <= tolerance. Rounded forms ("1.2M") get a tolerance. */
  tolerance: number;
  raw: string;
  index: number;
};

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN = "۰۱۲۳۴۵۶۷۸۹";

/** Arabic-Indic and Persian digits to ASCII, Arabic thousands/decimal separators to "," and ".". Length-preserving. */
export function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹٬٫ ]/g, (ch) => {
    if (ch === "٬") return ",";
    if (ch === "٫") return ".";
    if (ch === " ") return " ";
    const i = ARABIC_INDIC.indexOf(ch);
    return String(i >= 0 ? i : PERSIAN.indexOf(ch));
  });
}

/** Patterns whose digits are never listing facts. Replaced by spaces so indices stay aligned. */
const NOT_FACTS: RegExp[] = [
  /\b[A-Z]{2,5}-[A-Z]-[A-Z0-9]{2,4}-\d{2,4}\b/gi, // listing references
  /\bPERMIT-[A-Z]+-\d+\b/gi,
  /\bStreet\s+\d+\b/gi,
  /\b\d{4}-Q[1-4]\b/gi,
  /\bQ[1-4]\b/gi,
  /\b\d{4}-\d{2}(?:-\d{2})?\b/g, // ISO dates
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, // 21/01, 21/01/2027
  /\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b/gi, // 6pm, 10:30 am
  /\b\d{1,2}:\d{2}\b/g,
  /الساعة\s*\d{1,2}/g,
  /(?:\+|\b0)\d[\d\s-]{6,}\d/g, // phone numbers
];

function mask(text: string): string {
  let out = text;
  for (const re of NOT_FACTS) out = out.replace(re, (m) => " ".repeat(m.length));
  return out;
}

const BEDROOM_UNIT = /^\s*-?\s*(?:bed(?:room)?s?|br|bhk|b\/r)\b/i;
const BEDROOM_UNIT_AR = /^\s*(?:غرف|غرفة|غرفه)/;
const SIZE_UNIT = /^\s*(?:sq\.?\s?ft\b|sqft\b|square\s+f(?:ee|oo)t\b|sq\.?\s?feet\b|ft²|قدم)/i;
const CURRENCY_BEFORE = /(?:\bAED|\bdhs?|\bdirhams?|درهم)\.?\s*$/i;
const CURRENCY_AFTER = /^\s*(?:AED\b|dhs?\b|dirhams?\b|درهم)/i;
/** A period after the number marks it as a price even without a currency: "about 6,900 a month", "٦٬٩٠٠ شهرياً". */
const PERIOD_AFTER = /^\s*(?:(?:AED|dhs?|dirhams?|درهم)\s*)?(?:a|per|\/|each|every)\s*(?:month|year|annum|yr|mo)\b|^\s*(?:monthly|yearly|annually)\b|^\s*(?:درهم\s*)?(?:شهري(?:اً|ا)?|سنوي(?:اً|ا)?|في\s+الشهر|في\s+السنة|بالشهر|بالسنة)/i;
const PERIOD_BEFORE = /(?:monthly|yearly|annual|per\s+month|a\s+month|per\s+year)\s+(?:rent\s+|payment\s+|instal(?:l)?ment\s+)?(?:of\s+|is\s+|at\s+)?$/i;

const MULTIPLIERS: { re: RegExp; factor: number }[] = [
  { re: /^\s?k\b/i, factor: 1e3 },
  { re: /^\s?thousand\b/i, factor: 1e3 },
  { re: /^\s*(?:ألف|الف|آلاف)/, factor: 1e3 },
  { re: /^\s?(?:lakhs?|lacs?)\b/i, factor: 1e5 },
  { re: /^\s?(?:million|mn)\b/i, factor: 1e6 },
  { re: /^\s?M\b/, factor: 1e6 }, // uppercase only: "100 m" is metres
  { re: /^m\b/, factor: 1e6 }, // "1.2m" glued to the number
  { re: /^\s*(?:مليون|ملايين)/, factor: 1e6 },
];

const NUMBER = /(?<![\w.,])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/g;

const WORD_NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const WORD_BEDROOMS = /\b(one|two|three|four|five|six|seven)[\s-]+(?:bed(?:room)?s?|br)\b/gi;
const STUDIO = /\bstudios?\b|ا?ستوديو/gi;
const AR_BEDROOM_WORDS: { re: RegExp; value: number }[] = [
  { re: /غرفتين|غرفتان/g, value: 2 },
  { re: /غرفة\s+(?:نوم\s+)?واحدة|غرفة\s+وصالة/g, value: 1 },
];

export function extractFactMentions(text: string): FactMention[] {
  const normalized = normalizeDigits(text);
  const masked = mask(normalized);
  const out: FactMention[] = [];

  for (const m of masked.matchAll(NUMBER)) {
    const index = m.index;
    const intPart = m[1] ?? "";
    const decimals = m[2] ?? "";
    const base = Number(intPart.replace(/,/g, "") + (decimals ? `.${decimals}` : ""));
    let end = index + m[0].length;
    let after = masked.slice(end, end + 30);
    const before = masked.slice(Math.max(0, index - 12), index);

    const bedUnit = BEDROOM_UNIT.exec(after) ?? BEDROOM_UNIT_AR.exec(after);
    if (bedUnit) {
      out.push({ kind: "bedrooms", value: base, tolerance: 0, raw: (m[0] + bedUnit[0]).trim(), index });
      continue;
    }

    let value = base;
    let tolerance = 0;
    let multiplied = false;
    for (const { re, factor } of MULTIPLIERS) {
      const mm = re.exec(after);
      if (mm) {
        value = Math.round(base * factor);
        tolerance = (10 ** -decimals.length * factor) / 2;
        multiplied = true;
        end += mm[0].length;
        after = masked.slice(end, end + 30);
        break;
      }
    }

    const raw = normalized.slice(index, end).trim();
    const sizeUnit = SIZE_UNIT.exec(after);
    if (sizeUnit) {
      out.push({ kind: "size", value, tolerance, raw: (raw + sizeUnit[0]).trim(), index });
    } else if (multiplied || CURRENCY_BEFORE.test(before) || CURRENCY_AFTER.test(after) || PERIOD_AFTER.test(after) || PERIOD_BEFORE.test(masked.slice(Math.max(0, index - 30), index)) || value >= 10_000) {
      out.push({ kind: "price", value, tolerance, raw, index });
    }
  }

  for (const m of masked.matchAll(WORD_BEDROOMS)) {
    out.push({ kind: "bedrooms", value: WORD_NUMBERS[(m[1] ?? "").toLowerCase()] ?? 0, tolerance: 0, raw: m[0], index: m.index });
  }
  for (const m of masked.matchAll(STUDIO)) {
    out.push({ kind: "bedrooms", value: 0, tolerance: 0, raw: m[0], index: m.index });
  }
  for (const { re, value } of AR_BEDROOM_WORDS) {
    for (const m of masked.matchAll(re)) out.push({ kind: "bedrooms", value, tolerance: 0, raw: m[0], index: m.index });
  }

  return out.sort((a, b) => a.index - b.index);
}

export function matches(mention: FactMention, value: number): boolean {
  return Math.abs(mention.value - value) <= mention.tolerance;
}

/** Words that mark a number as the lead's budget, checked just around the mention. */
const BUDGET_WORDING = /budget|ميزاني|حدود|within your|up to your|your (?:max|maximum)/i;

export function hasBudgetWording(text: string, mention: FactMention): boolean {
  const normalized = normalizeDigits(text);
  const around = normalized.slice(Math.max(0, mention.index - 40), mention.index + mention.raw.length + 30);
  return BUDGET_WORDING.test(around);
}

/**
 * Prices written in words ("one hundred and thirty thousand dirhams", "تسعون ألف درهم"). They cannot
 * be checked against a listing, so the validator asks for digits (D13).
 */
const EN_NUMBER_WORD = "(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|lakh|lakhs|crore|half|a)";
const EN_WORDS = new RegExp(`\\b${EN_NUMBER_WORD}(?:[\\s-]+(?:and[\\s-]+)?${EN_NUMBER_WORD})*\\b`, "gi");
const EN_MAGNITUDE = /\b(?:hundred|thousand|million|lakhs?|crore)\b/i;
const AR_WORDS = /(?:(?:واحد|اثن[اي]ن?|ثلاث[ةه]?|أربع[ةه]?|اربع[ةه]?|خمس[ةه]?|ست[ةه]?|سبع[ةه]?|ثماني?[ةه]?|تسع[ةه]?|عشر[ةه]?|عشرون|عشرين|ثلاثون|ثلاثين|أربعون|أربعين|اربعين|خمسون|خمسين|ستون|ستين|سبعون|سبعين|ثمانون|ثمانين|تسعون|تسعين|مئة|مائة|مئتا|مئتين|مائتين|ثلاثمائة|ثلاثمئة|أربعمائة|خمسمائة|نصف|و)\s*)+(?:ألف|الف|آلاف|مليون|ملايين)/g;
const PRICE_WORD = /\b(?:aed|dhs?|dirhams?|price|priced|rent|costs?|per\s+year|a\s+year|per\s+month|a\s+month|monthly|yearly|budget)\b|درهم|السعر|الإيجار|سنوي|شهري/i;

export type WordPrice = { raw: string; index: number };

export function findPricesInWords(text: string): WordPrice[] {
  const out: WordPrice[] = [];
  const near = (index: number, length: number) => PRICE_WORD.test(text.slice(Math.max(0, index - 30), index + length + 30));
  // "1.2 lakh", "113 thousand": digits with a magnitude word are ordinary figures, checked by extractFactMentions.
  const afterDigits = (index: number) => /\d[\d.,٫٬]*\s*$/.test(normalizeDigits(text.slice(Math.max(0, index - 12), index)));
  for (const m of text.matchAll(EN_WORDS)) {
    if (!EN_MAGNITUDE.test(m[0]) || !near(m.index, m[0].length) || afterDigits(m.index)) continue;
    out.push({ raw: m[0].trim(), index: m.index });
  }
  for (const m of text.matchAll(AR_WORDS)) {
    if (!/^(?:و\s*)?(?:ألف|الف|آلاف|مليون|ملايين)$/.test(m[0].trim()) && near(m.index, m[0].length) && !afterDigits(m.index)) out.push({ raw: m[0].trim(), index: m.index });
  }
  return out;
}

/** Wording that attributes a figure to the lead ("you mentioned 95k", "your 95k", "ذكرت"), checked just around it. */
const ATTRIBUTION = /\byou\s+(?:mentioned|saw|said|quoted|wrote|asked\s+about)\b|\byour\b|ذكرت|قلت|حسب\s+كلامك/i;

export function hasAttributionWording(text: string, mention: FactMention): boolean {
  const normalized = normalizeDigits(text);
  const around = normalized.slice(Math.max(0, mention.index - 40), mention.index + mention.raw.length + 30);
  return ATTRIBUTION.test(around);
}
