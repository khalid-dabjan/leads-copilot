import { createHash } from "node:crypto";
import { MockCrmListResponse, MockCrmNote, MockCrmRecord, type CrmContact, type CrmLead, type CrmUpsertResult, type MockCrmWrite } from "@lead-copilot/shared";
import { z } from "zod";
import { CrmError, type CrmAdapter } from "./adapter.js";
import { STATUS_WRITE, mergeRecords, nextStatus, normalizePhone, normalizeRecord, parseBedrooms, parseBudget, type NormalizedRecord } from "./normalize.js";

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;

/** Pages the adapter will read before giving up on one search. */
const MAX_PAGES = 50;
/** Notes written by the adapter end with a marker: kind and content hash, for idempotency. */
const MARKER = /\[lead-copilot:(summary|fields):([0-9a-f]{12})\]\s*$/;

const aed = (n: number) => `AED ${n.toLocaleString("en-US")}`;
const beds = (n: number) => (n === 0 ? "Studio" : `${n} bed`);
const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);

/**
 * Adapter for the messy mock CRM (services/mock-crm). Normalizes phones, dates, budgets, areas and
 * statuses; merges duplicate records; never trusts the CRM's loose phone search (D20).
 */
export function createMockCrmAdapter(options: { baseUrl: string; fetch?: FetchLike; communities?: readonly string[] }): CrmAdapter {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const canonical = options.communities ?? [];

  async function call<T extends z.ZodType>(path: string, schema: T, init?: { method: string; body: unknown }): Promise<z.infer<T>> {
    const res = await fetchImpl(`${base}${path}`, init ? { method: init.method, headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) } : undefined);
    if (!res.ok) throw new CrmError(`CRM ${init?.method ?? "GET"} ${path} returned ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`, res.status);
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new CrmError(`CRM ${path} returned an unexpected shape: ${parsed.error.message}`);
    return parsed.data;
  }

  /** The CRM's search only matches digits loosely, so it finds candidates; full E.164 decides. */
  async function findRecords(e164: string, extraCommunities: readonly string[] = []): Promise<NormalizedRecord[]> {
    const q = e164.replace(/\D/g, "").slice(-9);
    const found: NormalizedRecord[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await call(`/contacts?q=${encodeURIComponent(q)}&page=${page}`, MockCrmListResponse);
      for (const raw of r.results) {
        const n = normalizeRecord(raw, [...canonical, ...extraCommunities]);
        // Junk records are never matched, and a match needs the full E.164 number (D20).
        if (n.valid && n.phoneE164 === e164) found.push(n);
      }
      if (!r.has_more) break;
    }
    return found;
  }

  async function latestMarker(contactId: string, kind: "summary" | "fields"): Promise<string | null> {
    const { results } = await call(`/contacts/${encodeURIComponent(contactId)}/notes`, z.object({ results: z.array(MockCrmNote) }));
    for (const n of [...results].reverse()) {
      const m = MARKER.exec(n.text);
      if (m && m[1] === kind) return m[2] ?? null;
    }
    return null;
  }

  /** Add a note unless the latest note of this kind has the same content. */
  async function addNoteOnce(contactId: string, kind: "summary" | "fields", body: string): Promise<boolean> {
    const h = hash(body);
    if ((await latestMarker(contactId, kind)) === h) return false;
    await call(`/contacts/${encodeURIComponent(contactId)}/notes`, MockCrmNote, { method: "POST", body: { text: `${body}\n\n[lead-copilot:${kind}:${h}]` } });
    return true;
  }

  function e164Of(phone: string): string {
    const p = normalizePhone(phone);
    if (!p.value) throw new CrmError(`"${phone}" is not a phone number`);
    return p.value;
  }

  return {
    async findContact(phone) {
      const [contact] = mergeRecords(await findRecords(e164Of(phone)));
      return contact ?? null;
    },

    async upsertLead(lead) {
      const e164 = e164Of(lead.phoneE164);
      const p = lead.profile;
      const [existing] = mergeRecords(await findRecords(e164, p.communities));
      const status = nextStatus(existing?.status ?? null, lead.status);

      // What we want the CRM to hold, in its current (camelCase) write format.
      const custom: NonNullable<MockCrmWrite["custom"]> = {
        ...(p.budgetMaxAed !== null ? { Budget: aed(p.budgetMaxAed) } : {}),
        ...(p.bedroomsMin !== null ? { Beds: beds(p.bedroomsMin) } : {}),
        ...(p.communities.length > 0 ? { Location: p.communities.join(", ") } : {}),
      };
      const write: MockCrmWrite = {
        ...(Object.keys(custom).length > 0 ? { custom } : {}),
        ...(existing?.status !== status ? { status: STATUS_WRITE[status] } : {}),
        // Never overwrite a name a person typed into the CRM.
        ...(lead.fullName && !existing?.fullName ? { name: lead.fullName } : {}),
        ...(!existing ? { phone: e164 } : {}),
      };

      let externalId: string;
      let stored: NormalizedRecord;
      if (existing) {
        externalId = existing.externalId;
        const rec = await call(`/contacts/${encodeURIComponent(externalId)}`, MockCrmRecord, { method: "PATCH", body: write });
        stored = normalizeRecord(rec, [...canonical, ...p.communities]);
      } else {
        const rec = await call("/contacts", MockCrmRecord, { method: "POST", body: write });
        stored = normalizeRecord(rec, [...canonical, ...p.communities]);
        externalId = stored.id;
      }

      // Fields this record's shape could not store must not be lost: keep them in a note.
      const dropped = droppedFields(write, stored);
      let notesAdded = 0;
      if (dropped.length > 0) {
        const body = `Fields this CRM record cannot store (kept here by Lead Copilot):\n${dropped.map((d) => `- ${d}`).join("\n")}`;
        if (await addNoteOnce(externalId, "fields", body)) notesAdded++;
      }
      if (lead.summary.trim() !== "" && (await addNoteOnce(externalId, "summary", lead.summary.trim()))) notesAdded++;

      return { externalId, created: !existing, statusWritten: status, notesAdded, droppedFields: dropped };
    },

    async listNotes(contactId) {
      const { results } = await call(`/contacts/${encodeURIComponent(contactId)}/notes`, z.object({ results: z.array(MockCrmNote) }));
      return results.map((n) => ({ text: n.text, createdOn: n.createdOn }));
    },

    async addNote(contactId, text) {
      const note = await call(`/contacts/${encodeURIComponent(contactId)}/notes`, MockCrmNote, { method: "POST", body: { text } });
      return { noteId: note.id };
    },
  };
}

/** Written values that do not read back from the stored record. */
export function droppedFields(write: MockCrmWrite, stored: NormalizedRecord): string[] {
  const out: string[] = [];
  const c = write.custom ?? {};
  if (c.Budget !== undefined && parseBudget(c.Budget).value !== stored.budgetAed) out.push(`Budget: ${c.Budget}`);
  if (c.Beds !== undefined && parseBedrooms(c.Beds).value !== stored.bedrooms) out.push(`Bedrooms: ${c.Beds}`);
  if (c.Location !== undefined && c.Location.split(", ").some((x) => !stored.communities.includes(x))) out.push(`Area: ${c.Location}`);
  if (write.name !== undefined && write.name !== stored.fullName) out.push(`Name: ${write.name}`);
  return out;
}

export type { CrmContact, CrmLead, CrmUpsertResult };
