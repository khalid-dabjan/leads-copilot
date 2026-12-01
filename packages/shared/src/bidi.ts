/**
 * Bidirectional text for Arabic replies (D24). In a right-to-left message, Latin runs such as
 * "Saffron Place" or "DNC-R-JVC-080" get reordered with the punctuation around them, so colons and
 * hyphens land on the wrong side. Wrapping each Latin run in Unicode isolates (FSI U+2068 ... PDI
 * U+2069) makes it a self-contained left-to-right island; the punctuation outside follows the Arabic.
 *
 * Applied when a reply is sent, after guardrail validation (guardrails see clean text). Idempotent.
 */
export const FSI = "⁨";
export const PDI = "⁩";

const ARABIC = /[؀-ۿݐ-ݿ]/g;
const LATIN = /[A-Za-z]/g;

/** True when the text is written mostly in Arabic script. */
export function isMostlyArabic(text: string): boolean {
  return (text.match(ARABIC)?.length ?? 0) > (text.match(LATIN)?.length ?? 0);
}

/**
 * The direction of one line, as Unicode's paragraph rules (P2-P3) define it: the first strong letter
 * decides, and text inside isolates is skipped. Browsers' dir="auto" does not reliably skip isolated
 * text, so an Arabic line that starts with an isolated ref would come out left to right.
 * Lines with no strong letter take the fallback (the message's direction).
 */
export function lineDirection(line: string, fallback: "rtl" | "ltr"): "rtl" | "ltr" {
  const visible = line.replace(/[\u2066-\u2068][^\u2069]*\u2069/g, "");
  const m = /[A-Za-z\u00C0-\u024F]|[\u0600-\u06FF\u0750-\u077F]/.exec(visible);
  if (!m) return fallback;
  return /[A-Za-z\u00C0-\u024F]/.test(m[0]) ? "ltr" : "rtl";
}

export function stripIsolates(text: string): string {
  return text.replace(/[⁦-⁩]/g, "");
}

/**
 * A Latin run starts with a Latin letter and continues through letters, digits, and joiners
 * (- . ' & /) and through spaces or commas that are followed by more Latin or digits. It never ends on
 * punctuation, so "Saffron Place:" isolates "Saffron Place" and leaves the colon outside.
 */
const LATIN_RUN = /[A-Za-z][A-Za-z0-9&'./-]*(?:[ ,]+[A-Za-z0-9][A-Za-z0-9&'./,-]*)*/g;

/** Isolates Latin runs in any text that contains Arabic; text without Arabic is returned unchanged. */
export function isolateLatinRuns(text: string): string {
  const clean = stripIsolates(text);
  if (!/[\u0600-\u06FF\u0750-\u077F]/.test(clean)) return clean;
  return clean.replace(LATIN_RUN, (run) => {
    const trimmed = run.replace(/[\s,.\-/]+$/, "");
    const rest = run.slice(trimmed.length);
    return `${FSI}${trimmed}${PDI}${rest}`;
  });
}
