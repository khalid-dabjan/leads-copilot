import { CrmStatus, MockCrmRecord, type CrmContact, type CrmParseIssue } from "@lead-copilot/shared";
import { parsePhoneNumberFromString } from "libphonenumber-js";

/**
 * Normalizers for the mock CRM's messy values (D20). Each returns a value or null plus the problem,
 * so the caller can record a parse issue instead of guessing.
 */

export type Parsed<T> = { value: T | null; problem: string | null };
const ok = <T>(value: T): Parsed<T> => ({ value, problem: null });
const fail = <T>(problem: string): Parsed<T> => ({ value: null, problem });
const empty = <T>(): Parsed<T> => ({ value: null, problem: null });

/** E.164. Local numbers are read as UAE. "Possible but not valid" numbers are kept, with a problem noted. */
export function normalizePhone(raw: string): Parsed<string> {
  const text = raw.trim();
  if (text === "") return empty();
  const p = parsePhoneNumberFromString(text, "AE");
  if (!p) return fail("not a phone number");
  if (p.isValid()) return ok(p.number);
  if (p.isPossible()) return { value: p.number, problem: "possible but not a valid number for its country" };
  return fail("not a phone number");
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** ISO date (YYYY-MM-DD) from ISO timestamps, DD/MM/YYYY (UAE order) or "June 24, 2025". */
export function parseCrmDate(raw: string): Parsed<string> {
  const text = raw.trim();
  if (text === "") return empty();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return ok(`${iso[1]}-${iso[2]}-${iso[3]}`);
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (dmy) return validDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  const long = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(text);
  if (long) {
    const m = MONTHS.indexOf((long[1] ?? "").toLowerCase());
    if (m >= 0) return validDate(Number(long[3]), m + 1, Number(long[2]));
  }
  return fail("unknown date format");
}

function validDate(y: number, m: number, d: number): Parsed<string> {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return fail("not a calendar date");
  return ok(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
}

/** Whole dirhams from "AED 65,000", "115k", "135K/yr", "2.00 mil", "AED 1.1M", "4150000.0000000005", "850.0000000000001k". */
export function parseBudget(raw: string): Parsed<number> {
  const text = raw.trim().toLowerCase().replace(/^aed\s*/, "").replace(/\s*\/\s*yr$/, "").replace(/,/g, "");
  if (text === "") return empty();
  const m = /^(\d+(?:\.\d+)?)\s*(k|m|mil|million)?$/.exec(text);
  if (!m) return fail("unknown budget format");
  const factor = m[2] === "k" ? 1e3 : m[2] ? 1e6 : 1;
  return ok(Math.round(Number(m[1]) * factor));
}

/** "1BR", "1 bed", "2 bed", "Studio", "0BR", "3" -> bedrooms (studio = 0). */
export function parseBedrooms(raw: string): Parsed<number> {
  const text = raw.trim().toLowerCase();
  if (text === "") return empty();
  if (text === "studio") return ok(0);
  const m = /^(\d+)\s*(?:br|bed|beds|bedrooms?)?$/.exec(text);
  return m ? ok(Number(m[1])) : fail("unknown bedrooms format");
}

/** Area nicknames this CRM uses, to the canonical community names. */
const AREA_ALIASES: Record<string, string> = {
  marina: "Dubai Marina",
  "dubai marina": "Dubai Marina",
  dhe: "Dubai Hills Estate",
  "dubai hills": "Dubai Hills Estate",
  "dubai hills estate": "Dubai Hills Estate",
  jvc: "Jumeirah Village Circle",
  "jumeirah village": "Jumeirah Village Circle",
  "jumeirah village circle": "Jumeirah Village Circle",
  jlt: "Jumeirah Lake Towers",
  "jumeirah lake towers": "Jumeirah Lake Towers",
  dt: "Downtown Dubai",
  downtown: "Downtown Dubai",
  "downtown dubai": "Downtown Dubai",
  bb: "Business Bay",
  "bus. bay": "Business Bay",
  "business bay": "Business Bay",
};

export function parseArea(raw: string, canonical: readonly string[] = []): Parsed<string[]> {
  const parts = raw
    .split(/[,/]| and /i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return empty();
  // Unknown areas are kept as written, with a problem noted: never drop what the CRM holds.
  const out: string[] = [];
  const unknown: string[] = [];
  for (const p of parts) {
    const key = p.toLowerCase();
    const hit = AREA_ALIASES[key] ?? canonical.find((c) => c.toLowerCase() === key);
    if (!hit) unknown.push(p);
    const value = hit ?? p;
    if (!out.includes(value)) out.push(value);
  }
  return { value: out, problem: unknown.length > 0 ? `unknown area ${unknown.map((u) => `"${u}"`).join(", ")}` : null };
}

/** Free-text statuses seen in this CRM, lowercased, to the CrmLead status. */
export const STATUS_MAP: Record<string, CrmStatus> = {
  "": "new",
  new: "new",
  "new lead": "new",
  "no answer": "contacted",
  "follow up": "contacted",
  "f/up": "contacted",
  "na - call later": "contacted",
  cold: "contacted",
  hot: "qualified",
  "hot lead": "qualified",
  "viewing booked": "viewing_booked",
  "viewing done": "viewing_booked",
  "not interested": "lost",
  "lost - went with other agent": "lost",
  lost: "lost",
  won: "won",
  qualified: "qualified",
  contacted: "contacted",
};

export function parseStatus(raw: string | null): Parsed<CrmStatus> {
  const key = (raw ?? "").trim().toLowerCase();
  const hit = STATUS_MAP[key];
  return hit ? ok(hit) : fail("unknown status");
}

/** How this CRM writes each status back (its current vocabulary). */
export const STATUS_WRITE: Record<CrmStatus, string> = {
  new: "New",
  contacted: "Follow up",
  qualified: "Hot",
  viewing_booked: "Viewing booked",
  won: "Won",
  lost: "Lost",
};

/** Status order for forward-only updates. Lost is outside the order: set only explicitly. */
const STATUS_RANK: Record<Exclude<CrmStatus, "lost">, number> = { new: 0, contacted: 1, qualified: 2, viewing_booked: 3, won: 4 };

/** The status to write: never move a lead backwards; "lost" only when explicitly asked for. */
export function nextStatus(current: CrmStatus | null, wanted: CrmStatus): CrmStatus {
  if (wanted === "lost") return "lost";
  if (current === null || current === "lost") return wanted;
  return STATUS_RANK[current] >= STATUS_RANK[wanted] ? current : wanted;
}

// ---------- one record ----------

export type NormalizedRecord = Omit<CrmContact, "externalId" | "duplicateIds" | "raw" | "alternateNames"> & { id: string; rawRecord: MockCrmRecord };

/** Words people type when they have no real value: a name made only of these is not a name. */
const PLACEHOLDER_NAME_WORDS = new Set(["test", "testing", "n/a", "na", "unknown", "none", "null", "asdf", "x", "xx", "xxx", "-", ".", "?"]);

export function isUsableName(name: string | null): boolean {
  const words = (name ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  return words.length > 0 && !words.every((w) => PLACEHOLDER_NAME_WORDS.has(w));
}

/** Read one raw record of any shape into normalized fields, collecting every value that failed to parse. */
export function normalizeRecord(input: unknown, canonical: readonly string[] = []): NormalizedRecord {
  const r = MockCrmRecord.parse(input);
  const f =
    "contactId" in r
      ? { id: String(r.contactId), name: r.name, phone: r.phone, email: null, status: r.status, created: r.createdOn, budget: r.custom.Budget ?? "", area: r.custom.Location ?? "", beds: r.custom.Beds ?? "", notes: null }
      : "ID" in r
        ? { id: r.ID, name: r["Full Name"], phone: r.Mobile, email: r.Email, status: r.Status, created: r.Created, budget: r.Budget, area: r.Area, beds: "", notes: r.Notes }
        : { id: r.id, name: `${r.first_name} ${r.last_name}`, phone: r.phone_no, email: r.email, status: r.lead_status, created: r.created_at, budget: r.budget_aed, area: r.preferred_area, beds: r.bedrooms, notes: null };

  const issues: CrmParseIssue[] = [];
  const take = <T>(field: string, value: string | null, parsed: Parsed<T>): T | null => {
    if (parsed.problem) issues.push({ recordId: f.id, field, value: value ?? "null", problem: parsed.problem });
    return parsed.value;
  };
  const status = parseStatus(f.status);
  const phoneE164 = take("phone", f.phone, normalizePhone(f.phone));
  const fullName = f.name.trim() || null;
  const valid = phoneE164 !== null || isUsableName(fullName);

  return {
    id: f.id,
    fullName,
    phoneE164,
    valid,
    invalidReason: valid ? null : `no valid phone ("${f.phone}") and no usable name ("${f.name}")`,
    email: f.email?.trim() || null,
    status: take("status", f.status, status) ?? "new",
    rawStatus: f.status,
    createdAt: take("created", f.created, parseCrmDate(f.created)),
    budgetAed: take("budget", f.budget, parseBudget(f.budget)),
    communities: take("area", f.area, parseArea(f.area, canonical)) ?? [],
    bedrooms: take("bedrooms", f.beds, parseBedrooms(f.beds)),
    notes: f.notes?.trim() || null,
    parseIssues: issues,
    rawRecord: r,
  };
}

// ---------- duplicates ----------

/**
 * Merge records into contacts by normalized phone. The most recently created record is primary;
 * empty fields are filled from the others. Records without a phone stay on their own.
 */
export function mergeRecords(records: NormalizedRecord[]): CrmContact[] {
  const groups = new Map<string, NormalizedRecord[]>();
  for (const r of records) {
    const key = r.phoneE164 ?? `no-phone:${r.id}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].map((group) => {
    const sorted = [...group].sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || a.id.localeCompare(b.id));
    const [primary, ...rest] = sorted as [NormalizedRecord, ...NormalizedRecord[]];
    const firstSet = <K extends keyof NormalizedRecord>(k: K) => sorted.map((r) => r[k]).find((v) => v !== null && !(Array.isArray(v) && v.length === 0)) ?? primary[k];
    const fullName = firstSet("fullName");
    const names = sorted.map((r) => r.fullName).filter((n): n is string => n !== null && isUsableName(n));
    const alternateNames = [...new Map(names.filter((n) => n.toLowerCase() !== fullName?.toLowerCase()).map((n) => [n.toLowerCase(), n])).values()];
    const valid = sorted.some((r) => r.valid);
    return {
      externalId: primary.id,
      duplicateIds: rest.map((r) => r.id),
      fullName,
      alternateNames,
      phoneE164: primary.phoneE164,
      valid,
      invalidReason: valid ? null : primary.invalidReason,
      email: firstSet("email"),
      status: primary.status,
      rawStatus: primary.rawStatus,
      createdAt: primary.createdAt,
      budgetAed: firstSet("budgetAed"),
      communities: firstSet("communities"),
      bedrooms: firstSet("bedrooms"),
      notes: sorted.map((r) => r.notes).filter(Boolean).join(" / ") || null,
      parseIssues: sorted.flatMap((r) => r.parseIssues),
      raw: sorted.map((r) => r.rawRecord as Record<string, unknown>),
    };
  });
}
