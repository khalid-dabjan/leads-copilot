/**
 * The name to greet a lead by (D29). A name the lead stated (profile.name) always wins. Otherwise the
 * WhatsApp contact display name is used, but only when it looks like a real first name: contact names
 * are often a business ("Dubai Homes LLC"), a nickname with emoji, a phone number or "Customer".
 * The contact name is never written into the profile.
 */

const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "eng", "sheikh", "sheikha", "السيد", "السيدة", "د", "م"]);
const NOT_A_NAME = new Set([
  "lead", "customer", "client", "unknown", "user", "sales", "admin", "info", "office", "manager", "agent", "broker",
  "realty", "properties", "property", "real", "estate", "llc", "ltd", "company", "test", "me", "sir", "madam",
  "hi", "hello", "whatsapp", "business", "team", "home", "homes", "group", "services", "trading", "dubai", "uae",
  "عميل", "مكتب", "عقارات", "شركة",
]);
const BUSINESS = /\b(?:llc|ltd|fze|fzco|properties|realty|real estate|group|services|trading|holdings|investments?)\b/i;
const NAME_TOKEN = /^\p{L}[\p{L}'’-]{1,19}$/u;

/** "MARK" -> "Mark", "anne-marie" -> "Anne-Marie"; scripts without case are unchanged. */
function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[-'’])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

export function firstNameFromContact(contactName: string | null | undefined): string | null {
  if (!contactName) return null;
  const name = contactName.normalize("NFC").trim();
  if (name === "" || BUSINESS.test(name) || /[\d@#/\\]/.test(name)) return null;
  const tokens = name.split(/\s+/);
  const first = TITLES.has(tokens[0]!.toLowerCase().replace(/\.$/, "")) ? tokens[1] : tokens[0];
  if (!first || !NAME_TOKEN.test(first) || NOT_A_NAME.has(first.toLowerCase())) return null;
  return titleCase(first);
}

/** The first name the drafter may use: the stated name's first word, else a plausible contact first name. */
export function greetingName(statedName: string | null, contactName: string | null | undefined): string | null {
  const stated = statedName?.trim().split(/\s+/)[0];
  if (stated) return stated;
  return firstNameFromContact(contactName);
}
