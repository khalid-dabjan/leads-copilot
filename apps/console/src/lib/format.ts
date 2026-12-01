/** Formatting for the console. Numbers in tables use the `tnum` utility; these return strings only. */

export const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;

/** "AED 240k", "AED 1.2M": for tight spots like chips. */
export function aedShort(n: number): string {
  if (n >= 1_000_000) return `AED ${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 2).replace(/\.?0+$/, "")}M`;
  if (n >= 1_000) return `AED ${Math.round(n / 1_000)}k`;
  return `AED ${n}`;
}

/** Costs are tiny: show 4 decimals under a cent, 3 under a dollar. */
export function usd(n: number): string {
  if (n === 0) return "$0";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  if (n < 1) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
export const percent = (x: number) => `${Math.round(x * 100)}%`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "28 Feb 2027" from an ISO date; anything else as is. */
export function shortDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : iso;
}

/** "now", "4m", "2h", "3d" relative to `now`. */
export function relative(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** "just now", "4m ago", "2h ago". */
export const ago = (iso: string, now: number) => {
  const r = relative(iso, now);
  return r === "now" ? "just now" : `${r} ago`;
};

/** Clock time in Dubai: "10:28". */
export function clock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" }).format(new Date(iso));
}

/** Country codes our leads use, longest first, so "+971" wins over "+97". */
const COUNTRY_CODES = ["971", "966", "974", "965", "968", "973", "44", "49", "91", "33", "7", "1"];

/** "+971 50 111 0001", "+7 916 111 0007", "+44 7501 234567": split after the country code. */
export function phone(e164: string): string {
  const digits = e164.replace(/^\+/, "");
  const cc = COUNTRY_CODES.find((c) => digits.startsWith(c));
  if (!cc) return e164;
  const rest = digits.slice(cc.length);
  if (cc === "971") return `+971 ${rest.slice(0, 2)} ${rest.slice(2, 5)} ${rest.slice(5)}`;
  if (cc === "44" || cc === "49") return `+${cc} ${rest.slice(0, 4)} ${rest.slice(4)}`;
  return `+${cc} ${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`;
}

export const capitalize = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** The name to show for a lead: their name, or their phone number when we have none. */
export const leadLabel = (name: string | null, e164: string) => name ?? phone(e164);

/** True when the text is mostly Arabic script, to set font and direction. */
export const isArabic = (text: string) => (text.match(/[؀-ۿ]/g)?.length ?? 0) > (text.match(/[A-Za-z]/g)?.length ?? 0);

export const ACTION_LABEL: Record<string, string> = {
  ask: "Ask",
  recommend: "Recommend",
  propose_viewing: "Propose viewing",
  handoff: "Handoff",
  close: "Close",
};

export const REASON_LABEL: Record<string, string> = {
  negotiation: "negotiation",
  legal_or_contract: "legal or contract",
  complaint: "complaint",
  abusive: "abusive",
  asked_for_human: "asked for a human",
  out_of_scope: "out of scope",
  low_confidence: "low confidence",
  guardrail_failed: "guardrails failed",
};

export const ISSUE_LABEL: Record<string, string> = {
  unknown_listing: "Unknown listing",
  number_not_in_listings: "Number not in listings",
  language_mismatch: "Language mismatch",
  missed_handoff: "Missed handoff",
  promise_made: "Promise made",
  empty_reply: "Empty reply",
};
