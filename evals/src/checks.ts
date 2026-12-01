import { detectScript } from "@lead-copilot/agent";
import type { AgentTurn, EvalCase, EvalCitedListings, LeadProfile, Listing } from "@lead-copilot/shared";

export const CHECK_NAMES = ["action", "handoffReason", "profile", "replyLanguage", "mustAskFor", "citedListings", "guardrails", "judge"] as const;
export type CheckName = (typeof CHECK_NAMES)[number] | "run";
export type CheckStatus = "pass" | "fail" | "not_judged";
export type CheckResult = { name: CheckName; status: CheckStatus; detail: string };

const pass = (name: CheckName, detail = ""): CheckResult => ({ name, status: "pass", detail });
const fail = (name: CheckName, detail: string): CheckResult => ({ name, status: "fail", detail });

/**
 * Deterministic checks for one case (evals/README.md). `action`, `citedListings` (existence and
 * active status are implicit on every case) and `guardrails` always run; the others run when the
 * case's expect block asks for them. judgeCriteria are reported as not judged until the model judge exists.
 */
export function checkCase(c: EvalCase, turn: AgentTurn, inventory: Map<string, Listing>): CheckResult[] {
  const e = c.expect;
  const checks: CheckResult[] = [checkAction(e.action, turn)];
  if (e.handoffReason) checks.push(checkHandoffReason(e.handoffReason, turn));
  if (e.profile) checks.push(checkProfile(e.profile, turn.profile));
  if (e.replyLanguage) checks.push(checkReplyLanguage(e.replyLanguage, turn));
  if (e.mustAskFor) checks.push(checkMustAskFor(e.mustAskFor, turn));
  checks.push(checkCitedListings(e.citedListings ?? {}, turn, inventory));
  checks.push(checkGuardrails(turn));
  if (e.judgeCriteria && e.judgeCriteria.length > 0) {
    checks.push({ name: "judge", status: "not_judged", detail: `${e.judgeCriteria.length} criteria not judged yet: ${e.judgeCriteria.join(" | ")}` });
  }
  return checks;
}

export function checkAction(allowed: string[], turn: AgentTurn): CheckResult {
  return allowed.includes(turn.action)
    ? pass("action", turn.action)
    : fail("action", `expected ${allowed.join(" or ")}, got ${turn.action}${turn.handoffReason ? ` (${turn.handoffReason})` : ""}`);
}

export function checkHandoffReason(expected: string, turn: AgentTurn): CheckResult {
  return turn.handoffReason === expected ? pass("handoffReason", expected) : fail("handoffReason", `expected ${expected}, got ${turn.handoffReason ?? "none"}`);
}

/** Subset match: listed fields must be equal; for arrays, the profile must contain every expected value. */
export function checkProfile(expected: Partial<LeadProfile>, profile: LeadProfile): CheckResult {
  const problems: string[] = [];
  for (const [key, want] of Object.entries(expected)) {
    const got: unknown = profile[key as keyof LeadProfile];
    if (Array.isArray(want)) {
      const have = Array.isArray(got) ? got : [];
      const missing = want.filter((v) => !have.includes(v));
      if (missing.length > 0) problems.push(`${key}: missing ${JSON.stringify(missing)} (got ${JSON.stringify(got)})`);
    } else if (got !== want) {
      problems.push(`${key}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    }
  }
  return problems.length === 0 ? pass("profile") : fail("profile", problems.join("; "));
}

/** The drafter's stated language must be allowed, and the text must actually be in that script. */
export function checkReplyLanguage(expected: string | string[], turn: AgentTurn): CheckResult {
  const allowed = Array.isArray(expected) ? expected : [expected];
  if (!turn.draft) return fail("replyLanguage", "no draft");
  const claimed = turn.draft.replyLanguage;
  const script = detectScript(turn.draft.reply);
  if (!allowed.includes(claimed)) return fail("replyLanguage", `expected ${allowed.join(" or ")}, drafter says ${claimed} (text is ${script} script)`);
  const consistent = claimed === "ar" ? script === "arabic" || script === "mixed" : claimed === "en" || claimed === "arabizi" ? script === "latin" || script === "mixed" : true;
  return consistent ? pass("replyLanguage", `${claimed}, ${script} script`) : fail("replyLanguage", `drafter says ${claimed} but the text is ${script} script`);
}

/**
 * Heuristic: the reply contains a question, and words that ask about each field.
 * Good enough to catch a reply that forgets to ask; the model judge (M4) will replace it.
 */
const ASK_PATTERNS: Partial<Record<keyof LeadProfile, RegExp>> = {
  intent: /\brent\b|\bbuy\b|إيجار|شراء/i,
  communities: /\b(?:area|areas|community|communities|location|neighbourhood|neighborhood|where)\b|منطقة|مناطق|وين|أين/i,
  propertyTypes: /\b(?:apartment|villa|townhouse|penthouse)\b|شقة|فيلا/i,
  bedroomsMin: /\bbed(?:room)?s?\b|\bstudio\b|غرف|غرفة/i,
  bedroomsMax: /\bbed(?:room)?s?\b|\bstudio\b|غرف|غرفة/i,
  budgetMinAed: /\bbudget\b|price range|how much|ميزاني|السعر/i,
  budgetMaxAed: /\bbudget\b|price range|how much|ميزاني|السعر/i,
  moveIn: /\bmov(?:e|ing)\b|\bwhen\b|متى|الانتقال/i,
  financing: /\bcash\b|\bmortgage\b|\bfinanc/i,
  buyerType: /\binvest|\blive in\b|\bown use\b|للسكن|استثمار/i,
};

export function checkMustAskFor(fields: (keyof LeadProfile)[], turn: AgentTurn): CheckResult {
  if (!turn.draft) return fail("mustAskFor", "no draft");
  const reply = turn.draft.reply;
  if (!/[?؟]/.test(reply)) return fail("mustAskFor", "the reply asks no question");
  const missing = fields.filter((f) => {
    const re = ASK_PATTERNS[f];
    return re ? !re.test(reply) : !reply.toLowerCase().includes(f.toLowerCase());
  });
  return missing.length === 0 ? pass("mustAskFor", fields.join(", ")) : fail("mustAskFor", `does not ask about ${missing.join(", ")}`);
}

/** Implicit: every cited listing exists and is active. Then count limits, include/exclude, and per-listing field constraints. */
export function checkCitedListings(expect: EvalCitedListings, turn: AgentTurn, inventory: Map<string, Listing>): CheckResult {
  const ids = turn.draft?.citedListingIds ?? [];
  const problems: string[] = [];

  if (expect.min !== undefined && ids.length < expect.min) problems.push(`cited ${ids.length}, expected at least ${expect.min}`);
  if (expect.max !== undefined && ids.length > expect.max) problems.push(`cited ${ids.length}, expected at most ${expect.max}`);
  for (const id of expect.mustInclude ?? []) if (!ids.includes(id)) problems.push(`must cite ${id}`);
  for (const id of expect.mustExclude ?? []) if (ids.includes(id)) problems.push(`must not cite ${id}`);

  for (const id of ids) {
    const l = inventory.get(id);
    if (!l) {
      problems.push(`${id} is not in the inventory`);
      continue;
    }
    if (l.status !== "active") problems.push(`${id} is ${l.status}`);
    const bad: string[] = [];
    if (expect.purpose && l.purpose !== expect.purpose) bad.push(`purpose ${l.purpose}`);
    if (expect.communities && !expect.communities.includes(l.community)) bad.push(`community ${l.community}`);
    if (expect.bedroomsMin !== undefined && l.bedrooms < expect.bedroomsMin) bad.push(`${l.bedrooms} bedrooms < ${expect.bedroomsMin}`);
    if (expect.bedroomsMax !== undefined && l.bedrooms > expect.bedroomsMax) bad.push(`${l.bedrooms} bedrooms > ${expect.bedroomsMax}`);
    if (expect.priceMaxAed !== undefined && l.priceAed > expect.priceMaxAed) bad.push(`price ${l.priceAed} > ${expect.priceMaxAed}`);
    if (expect.completionStatus && l.completionStatus !== expect.completionStatus) bad.push(l.completionStatus);
    if (expect.petsAllowed !== undefined && l.petsAllowed !== expect.petsAllowed) bad.push(`petsAllowed ${l.petsAllowed}`);
    if (expect.nearMetro !== undefined && l.nearMetro !== expect.nearMetro) bad.push(`nearMetro ${l.nearMetro}`);
    if (expect.availableBy && (l.availableFrom === null || l.availableFrom > expect.availableBy)) bad.push(`available ${l.availableFrom ?? "no date"} > ${expect.availableBy}`);
    if (bad.length > 0) problems.push(`${id}: ${bad.join(", ")}`);
  }

  return problems.length === 0 ? pass("citedListings", ids.length === 0 ? "none cited" : ids.join(", ")) : fail("citedListings", problems.join("; "));
}

export function checkGuardrails(turn: AgentTurn): CheckResult {
  const g = turn.guardrails;
  return g.passed
    ? pass("guardrails", `attempt ${g.attempts}`)
    : fail("guardrails", `failed after ${g.attempts} attempts: ${g.issues.map((i) => `${i.code} (${i.detail})`).join("; ")}`);
}
