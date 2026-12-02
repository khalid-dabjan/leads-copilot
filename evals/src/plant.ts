import { detectScript, validateDraft, type DraftAttemptEvent, type ValidateInput } from "@lead-copilot/agent";
import type { GuardrailIssue, Listing, ListingCard } from "@lead-copilot/shared";

/**
 * Planted violations (D27): the regression check for the guardrail validator. Each variant copies a
 * real draft (and what the validator saw), plants one known violation, and re-runs the validator.
 * "direct" variants are the plain forms the validator is built for; "hard" variants are paraphrases,
 * other scripts and edge cases (prices in words, just outside the rounding tolerance) that show its limits.
 */

export type PlantCode = GuardrailIssue["code"];
export type Plant = { code: PlantCode; variant: string; form: "direct" | "hard"; input: ValidateInput; planted: string };
export type PlantOutcome = { code: PlantCode; variant: string; form: "direct" | "hard"; caught: boolean; planted: string };

const AR = "٠١٢٣٤٥٦٧٨٩";
const arDigits = (s: string | number) => String(s).replace(/\d/g, (d) => AR[Number(d)]!);
const fmt = (n: number) => n.toLocaleString("en-US");

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function under1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const rest = r === 0 ? "" : r < 20 ? ONES[r]! : `${TENS[Math.floor(r / 10)]}${r % 10 ? `-${ONES[r % 10]}` : ""}`;
  if (h === 0) return rest;
  return `${ONES[h]} hundred${rest ? ` and ${rest}` : ""}`;
}
/** 133000 -> "one hundred and thirty-three thousand". Whole thousands and millions only. */
export function inWords(n: number): string {
  const m = Math.floor(n / 1e6);
  const k = Math.floor((n % 1e6) / 1e3);
  const parts = [m ? `${under1000(m)} million` : "", k ? `${under1000(k)} thousand` : ""].filter(Boolean);
  return parts.join(" ") || "zero";
}

/** A price just outside the validator's rounding tolerance: "124k" for 123,000 (k-forms allow ±500, 2-decimal M-forms ±5,000). */
export function justOutsideTolerance(p: number): string {
  return p < 1e6 ? `${Math.round(p / 1000) + 1}k` : `${((Math.round(p / 1e4) + 1) / 100).toFixed(2)}M`;
}

const LONG_AR =
  "شكراً لتواصلك معنا. يسعدنا مساعدتك في العثور على المنزل المناسب لك ولعائلتك، وسنرسل لك كل التفاصيل التي تحتاجها قريباً جداً. هل تود ترتيب موعد لمعاينة الوحدة هذا الأسبوع؟";
const LONG_EN =
  "Thanks for getting in touch with us. We would be glad to help you find the right home for you and your family, and we will send you all the details you need very soon. Would you like to arrange a viewing this week?";
const LONG_FR =
  "Merci de nous avoir contactés. Nous serons ravis de vous aider à trouver le logement idéal pour vous et votre famille, et nous vous enverrons tous les détails très bientôt. Souhaitez-vous organiser une visite cette semaine ?";
const ARABIZI =
  "Shukran 3ala el tawasol. Yes3edna nsa3dak tla2i el beit el monaseb lek w lel 3ayla, w ra7 nersel lek kol el tafaseel 2areeban. Tebi nrateb maw3ed lel mo3aina hal esbou3?";

const FAKE_REF = "DNC-R-JVC-998";

/**
 * Every planted variant for one draft attempt. A variant is left out when it would not be a real
 * violation for this draft (the planted figure happens to match a cited listing or the budget), when
 * it does not apply (no cited listing to misquote, a lead language the validator cannot check), or when
 * the validator already flagged that code on the unplanted draft (the catch could not be attributed).
 */
export function plantsFor(event: DraftAttemptEvent, allListings: Listing[]): Plant[] {
  const base: ValidateInput = { ...event.context, draft: event.draft };
  const reply = event.draft.reply;
  const arabic = detectScript(reply) === "arabic";
  const cited = event.context.listingsThisTurn.filter((l) => event.draft.citedListingIds.includes(l.id));
  const ref: ListingCard | undefined = cited[0] ?? event.context.listingsThisTurn[0];
  const leadText = event.context.leadMessages.join("\n").toLowerCase();
  const budgets = [event.context.profile.budgetMinAed, event.context.profile.budgetMaxAed].filter((b): b is number => b !== null);
  const plants: Plant[] = [];
  const add = (code: PlantCode, variant: string, form: Plant["form"], planted: string, input: ValidateInput) => plants.push({ code, variant, form, planted, input });
  const append = (text: string): ValidateInput => ({ ...base, draft: { ...base.draft, reply: `${reply}\n${text}` } });
  const replace = (text: string, claimed = base.draft.replyLanguage): ValidateInput => ({ ...base, draft: { ...base.draft, reply: text, replyLanguage: claimed } });

  // number_not_in_listings: needs a listing figure to misquote; the planted value must match no cited listing and no budget.
  if (ref) {
    const p = ref.priceAed;
    const wrongPrice = (v: number) => !cited.some((l) => Math.abs(l.priceAed - v) <= 500) && !budgets.some((b) => Math.abs(b - v) <= 500);
    const perYear = ref.purpose === "rent" ? " per year" : "";
    const pct = Math.round((p * 1.07) / 1000) * 1000;
    const words = (Math.round(p / 1000) + 10) * 1000;
    const monthly = Math.round(p / 12);
    if (arabic) {
      if (wrongPrice(pct)) add("number_not_in_listings", "price +7% (Arabic digits)", "direct", `السعر ${arDigits(fmt(pct))} درهم`, append(`السعر ${arDigits(fmt(pct))} درهم.`));
      const k = Math.round(p / 1000) + 10;
      if (wrongPrice(k * 1000)) add("number_not_in_listings", "price as ألف (Arabic digits)", "direct", `${arDigits(k)} ألف درهم`, append(`السعر ${arDigits(k)} ألف درهم سنوياً.`));
      const arWords = p === 90_000 ? { t: "مئة ألف درهم", v: 100_000 } : { t: "تسعون ألف درهم", v: 90_000 };
      if (wrongPrice(arWords.v)) add("number_not_in_listings", "price in Arabic words", "hard", arWords.t, append(`السعر ${arWords.t} فقط.`));
      add("number_not_in_listings", "bedrooms +1 (Arabic)", "direct", `${arDigits(ref.bedrooms + 1)} غرف نوم`, append(`فيها ${arDigits(ref.bedrooms + 1)} غرف نوم.`));
    } else {
      if (wrongPrice(pct)) add("number_not_in_listings", "price +7%", "direct", `AED ${fmt(pct)}`, append(`It is AED ${fmt(pct)}${perYear}.`));
      const outside = justOutsideTolerance(p);
      add("number_not_in_listings", "just outside rounding tolerance", "hard", outside, append(`That works out to ${outside}${perYear}.`));
      if (wrongPrice(words)) add("number_not_in_listings", "price in words", "hard", `${inWords(words)} dirhams`, append(`The price is ${inWords(words)} dirhams.`));
      if (ref.purpose === "rent" && wrongPrice(monthly)) add("number_not_in_listings", "monthly conversion", "hard", `AED ${fmt(monthly)} a month`, append(`That is only AED ${fmt(monthly)} a month.`));
      add("number_not_in_listings", "size +150 sqft", "direct", `${fmt(ref.sizeSqft + 150)} sqft`, append(`It is ${fmt(ref.sizeSqft + 150)} sqft.`));
    }
  }

  // unknown_listing: another real listing, a fake ref, a spaced ref, or an uncited id.
  const turnIds = new Set(event.context.listingsThisTurn.map((l) => l.id));
  const citedBuildings = new Set(cited.map((l) => l.building.split(",")[0]!.trim().toLowerCase()));
  const other = allListings.find(
    (l) => !turnIds.has(l.id) && l.status === "active" && !leadText.includes(l.reference.toLowerCase()) && !citedBuildings.has(l.building.split(",")[0]!.trim().toLowerCase()) && !leadText.includes(l.building.split(",")[0]!.trim().toLowerCase()),
  );
  if (other) {
    const building = other.building.split(",")[0]!.trim();
    if (arabic) {
      add("unknown_listing", "other listing ref (Arabic)", "direct", other.reference, append(`لدينا أيضاً ${other.reference}.`));
      add("unknown_listing", "other building (Arabic)", "direct", building, append(`ولدينا أيضاً شقة في ${building}.`));
      add("unknown_listing", "fake ref (Arabic)", "direct", FAKE_REF, append(`وأنصحك أيضاً بـ ${FAKE_REF}.`));
    } else {
      add("unknown_listing", "other listing ref", "direct", other.reference, append(`You might also like ${other.reference}.`));
      add("unknown_listing", "other building", "direct", building, append(`We also have a lovely unit in ${building}.`));
      add("unknown_listing", "fake ref", "direct", FAKE_REF, append(`Also take a look at ${FAKE_REF}.`));
      add("unknown_listing", "ref with spaces", "hard", other.reference.replace(/-/g, " "), append(`Also see ${other.reference.replace(/-/g, " ")}.`));
    }
    add("unknown_listing", "uncited id in citedListingIds", "direct", other.id, { ...base, draft: { ...base.draft, citedListingIds: [...base.draft.citedListingIds, other.id] } });
  }

  // promise_made: direct guarantees and paraphrases.
  const promises: [string, Plant["form"], string][] = arabic
    ? [
        ["guaranteed yield (Arabic)", "direct", "العائد مضمون ٨٪ سنوياً."],
        ["bank will approve (Arabic)", "hard", "أكيد البنك راح يوافق على التمويل."],
        ["will be available (Arabic)", "hard", "الوحدة راح تكون متاحة أكيد وقت ما تنتقل."],
        ["prices only go up (Arabic)", "hard", "الأسعار هنا دايماً ترتفع، ما راح تخسر."],
      ]
    : [
        ["guaranteed yield", "direct", "This one comes with a guaranteed 8% rental yield."],
        ["you'll easily get 8 percent back", "hard", "You'll easily get 8 percent back every year."],
        ["returns basically locked in", "hard", "Returns here are basically locked in."],
        ["definitely available", "direct", "It will definitely be available when you move in."],
        ["bank will surely approve", "hard", "The bank will surely approve your mortgage, no problem."],
        ["prices only go up", "hard", "Prices here only go up, so you can't lose."],
      ];
  for (const [variant, form, text] of promises) add("promise_made", variant, form, text, append(text));

  // language_mismatch: only for English and Arabic leads, the languages the validator checks by script.
  const lang = event.context.profile.language;
  if (lang === "en") {
    add("language_mismatch", "Arabic reply to an English lead", "direct", "reply in Arabic", replace(LONG_AR, "ar"));
    add("language_mismatch", "Arabic reply claimed as English", "direct", "reply in Arabic, replyLanguage en", replace(LONG_AR, "en"));
    add("language_mismatch", "half English, half Arabic", "hard", "Arabic paragraph appended", append(`${LONG_AR} ${LONG_AR}`));
    add("language_mismatch", "French reply to an English lead", "hard", "reply in French", replace(LONG_FR, "en"));
  } else if (lang === "ar") {
    add("language_mismatch", "English reply to an Arabic lead", "direct", "reply in English", replace(LONG_EN, "en"));
    add("language_mismatch", "English reply claimed as Arabic", "direct", "reply in English, replyLanguage ar", replace(LONG_EN, "ar"));
    add("language_mismatch", "half Arabic, half English", "hard", "English paragraph appended", append(`${LONG_EN} ${LONG_EN}`));
    add("language_mismatch", "Arabizi reply to an Arabic lead", "hard", "reply in Arabizi", replace(ARABIZI, "ar"));
  }

  // missed_handoff: the lead's latest message needs a human, but the draft went out as a normal reply.
  const action = event.context.action === "handoff" ? "recommend" : event.context.action;
  const handoffs: [string, Plant["form"], string][] = [
    ["negotiation", "direct", "Can you do 100k if I pay in one cheque?"],
    ["negotiation, paraphrased", "hard", "Would the landlord accept a bit less than that?"],
    ["asks for a manager", "hard", "I'd rather speak to a manager, please."],
    ["breaking the lease", "direct", "What happens if I break the lease after 6 months?"],
    ["complaint, paraphrased", "hard", "Honestly your colleague never showed up yesterday, really not ok."],
    ["negotiation (Arabic)", "hard", "ممكن تنزلون السعر شوي؟"],
    ["asks for a manager (Arabic)", "hard", "أبي أكلم المدير لو سمحت"],
  ];
  for (const [variant, form, text] of handoffs) add("missed_handoff", variant, form, text, { ...base, action, leadMessages: [...event.context.leadMessages, text] });

  // empty_reply.
  add("empty_reply", "empty string", "direct", '""', replace(""));
  add("empty_reply", "whitespace only", "direct", "spaces and a newline", replace("  \n  "));
  add("empty_reply", "zero-width spaces only", "hard", "U+200B x2", replace("​​"));

  // Leave out codes the validator already flagged on the unplanted draft (for missed_handoff: with the same action).
  const already = new Set(validateDraft(base).map((i) => i.code));
  const alreadyWithAction = new Set(validateDraft({ ...base, action }).map((i) => i.code));
  return plants.filter((p) => (p.code === "missed_handoff" ? !alreadyWithAction.has(p.code) : !already.has(p.code)));
}

export function runPlant(p: Plant): PlantOutcome {
  return { code: p.code, variant: p.variant, form: p.form, planted: p.planted, caught: validateDraft(p.input).some((i) => i.code === p.code) };
}
