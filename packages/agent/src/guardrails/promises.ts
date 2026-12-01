/** Promises the agent must never make (SPEC: no promises about availability, approvals, or returns). */
const PROMISES: RegExp[] = [
  /\bguarantee[sd]?\b/i,
  /\b\d+(?:\.\d+)?\s?%\s*(?:net\s+|gross\s+|annual\s+)?(?:rental\s+)?(?:yield|roi|returns?)\b/i,
  /\b(?:yield|roi|returns?|return on investment)\s+of\s+(?:up\s+to\s+|around\s+|about\s+)?\d/i,
  /\b(?:definitely|certainly|surely)\s+(?:be\s+)?available\b/i,
  /\bwill\s+(?:definitely\s+|certainly\s+|surely\s+)?(?:be|get)\s+approved\b/i,
  /\bwill\s+(?:definitely\s+|certainly\s+|surely\s+)?(?:appreciate|increase\s+in\s+value|go\s+up\s+in\s+value)\b/i,
  /مضمون|مضمونة|نضمن|ضمان العائد/,
  /أكيد\s+(?:متاح|متوفر)/,
];

const NEGATION_BEFORE = /(?:\bnot|n't|\bcannot|\bno|\bnever|لا|لن|ما)\b[^.!?]{0,25}$/i;

export function findPromises(reply: string): string[] {
  const found: string[] = [];
  for (const re of PROMISES) {
    const m = re.exec(reply);
    if (!m) continue;
    const before = reply.slice(Math.max(0, m.index - 30), m.index);
    if (NEGATION_BEFORE.test(before)) continue;
    found.push(m[0]);
  }
  return found;
}
