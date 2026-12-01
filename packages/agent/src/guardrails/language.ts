import type { Language } from "@lead-copilot/shared";
import type { z } from "zod";

type Lang = z.infer<typeof Language>;
export type Script = "arabic" | "latin" | "mixed" | "unknown";

const ARABIC_LETTER = /[ء-يٱ-ۓ]/g;
const LATIN_LETTER = /[A-Za-z]/g;

/** Which script the text is mostly written in. Pass `strip` for names and refs that stay Latin in any language. */
export function detectScript(text: string, strip: string[] = []): Script {
  let t = text.replace(/\b[A-Z]{2,5}-[A-Z]-[A-Z0-9]{2,4}-\d{2,4}\b/gi, " ");
  for (const s of strip) if (s) t = t.split(s).join(" ");
  const arabic = t.match(ARABIC_LETTER)?.length ?? 0;
  const latin = t.match(LATIN_LETTER)?.length ?? 0;
  if (arabic + latin === 0) return "unknown";
  const share = arabic / (arabic + latin);
  if (share >= 0.6) return "arabic";
  if (share <= 0.2) return "latin";
  return "mixed";
}

/** Scripts a reply may use for a lead writing in `lang`. Arabizi and mixed leads may get English or Arabic (see DECISIONS). */
const ALLOWED_FOR_LEAD: Record<Lang, Script[] | "any"> = {
  en: ["latin"],
  ar: ["arabic"],
  arabizi: "any",
  mixed: "any",
  other: "any",
};

/** Scripts consistent with what the drafter says it wrote. */
const CONSISTENT_WITH_CLAIM: Record<Lang, Script[] | "any"> = {
  en: ["latin", "mixed"],
  ar: ["arabic", "mixed"],
  arabizi: ["latin", "mixed"],
  mixed: "any",
  other: "any",
};

export function languageProblem(reply: string, leadLanguage: Lang, claimed: Lang, strip: string[]): string | null {
  const script = detectScript(reply, strip);
  if (script === "unknown") return null;
  const forLead = ALLOWED_FOR_LEAD[leadLanguage];
  if (forLead !== "any" && !forLead.includes(script)) {
    return `Lead writes "${leadLanguage}" but the reply is mostly ${script} script`;
  }
  const forClaim = CONSISTENT_WITH_CLAIM[claimed];
  if (forClaim !== "any" && !forClaim.includes(script)) {
    return `replyLanguage is "${claimed}" but the reply is mostly ${script} script`;
  }
  return null;
}
