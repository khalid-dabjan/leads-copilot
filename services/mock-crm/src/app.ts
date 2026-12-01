import { Hono } from "hono";
import { MockCrmRecord, MockCrmWrite, type MockCrmNote } from "@lead-copilot/shared";

/**
 * A deliberately messy CRM, like the ones agencies actually use (D20).
 * - Records come back raw, in three shapes (snake_case, Title Case, camelCase).
 * - Search `q` matches names by substring, and phones by digits (punctuation ignored), never by
 *   normalized number: "+971 55 462 0595" and "055 462 0595" are different strings to it.
 * - Results are paginated, 20 per page, with `has_more`.
 * - Writes take the current camelCase field names. On an older record they are mapped onto that
 *   record's own fields; unknown fields are silently dropped.
 * - New contacts get the camelCase shape and a numeric id.
 */
export const PAGE_SIZE = 20;

type Rec = MockCrmRecord;

export function recordId(r: Rec): string {
  return "contactId" in r ? String(r.contactId) : "ID" in r ? r.ID : r.id;
}
function recordName(r: Rec): string {
  return "contactId" in r ? r.name : "ID" in r ? r["Full Name"] : `${r.first_name} ${r.last_name}`;
}
function recordPhone(r: Rec): string {
  return "contactId" in r ? r.phone : "ID" in r ? r.Mobile : r.phone_no;
}
const digits = (s: string) => s.replace(/\D/g, "");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The current API writes dates as "June 24, 2025". */
function longDate(d: Date): string {
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export type MockCrm = {
  app: Hono;
  /** For tests and debugging: the raw records and notes as stored. */
  records(): Rec[];
  notes(): MockCrmNote[];
};

export function createMockCrm(seed: unknown[], options: { now?: () => Date } = {}): MockCrm {
  const now = options.now ?? (() => new Date());
  const records: Rec[] = seed.map((r) => MockCrmRecord.parse(structuredClone(r)));
  const notes: MockCrmNote[] = [];
  const find = (id: string) => records.find((r) => recordId(r) === id);
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/contacts", (c) => {
    const q = (c.req.query("q") ?? "").trim().toLowerCase();
    const page = Math.max(1, Number.parseInt(c.req.query("page") ?? "1", 10) || 1);
    const qDigits = digits(q);
    const matches = q
      ? records.filter((r) => recordName(r).toLowerCase().includes(q) || (qDigits.length >= 4 && digits(recordPhone(r)).includes(qDigits)))
      : records;
    const start = (page - 1) * PAGE_SIZE;
    return c.json({ results: matches.slice(start, start + PAGE_SIZE), page, has_more: start + PAGE_SIZE < matches.length });
  });

  app.get("/contacts/:id", (c) => {
    const r = find(c.req.param("id"));
    return r ? c.json(r) : c.json({ error: "contact not found" }, 404);
  });

  app.post("/contacts", async (c) => {
    const body = MockCrmWrite.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid body", issues: body.error.issues }, 422);
    if (!body.data.phone && !body.data.name) return c.json({ error: "name or phone is required" }, 422);
    const nextId = Math.max(3000, ...records.filter((r): r is Extract<Rec, { contactId: number }> => "contactId" in r).map((r) => r.contactId)) + 1;
    const rec: Rec = {
      contactId: nextId,
      name: body.data.name ?? "",
      phone: body.data.phone ?? "",
      status: body.data.status ?? "New",
      createdOn: longDate(now()),
      custom: { ...body.data.custom },
    };
    records.push(rec);
    return c.json(rec, 201);
  });

  app.patch("/contacts/:id", async (c) => {
    const r = find(c.req.param("id"));
    if (!r) return c.json({ error: "contact not found" }, 404);
    const body = MockCrmWrite.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid body", issues: body.error.issues }, 422);
    applyWrite(r, body.data);
    return c.json(r);
  });

  app.get("/contacts/:id/notes", (c) => {
    const id = c.req.param("id");
    if (!find(id)) return c.json({ error: "contact not found" }, 404);
    return c.json({ results: notes.filter((n) => n.contactId === id) });
  });

  app.post("/contacts/:id/notes", async (c) => {
    const id = c.req.param("id");
    if (!find(id)) return c.json({ error: "contact not found" }, 404);
    const body = (await c.req.json().catch(() => null)) as { text?: unknown } | null;
    if (typeof body?.text !== "string" || body.text.trim() === "") return c.json({ error: "text is required" }, 422);
    const note: MockCrmNote = { id: `n_${notes.length + 1}`, contactId: id, text: body.text, createdOn: longDate(now()) };
    notes.push(note);
    return c.json(note, 201);
  });

  return { app, records: () => records, notes: () => notes };
}

/** Map camelCase write fields onto whichever shape the record has. Fields it has no place for are dropped. */
function applyWrite(r: Rec, w: MockCrmWrite): void {
  if ("contactId" in r) {
    if (w.name !== undefined) r.name = w.name;
    if (w.phone !== undefined) r.phone = w.phone;
    if (w.status !== undefined) r.status = w.status;
    if (w.custom) r.custom = { ...r.custom, ...w.custom };
  } else if ("ID" in r) {
    if (w.name !== undefined) r["Full Name"] = w.name;
    if (w.phone !== undefined) r.Mobile = w.phone;
    if (w.status !== undefined) r.Status = w.status;
    if (w.custom?.Budget !== undefined) r.Budget = w.custom.Budget;
    if (w.custom?.Location !== undefined) r.Area = w.custom.Location;
    // This shape has no bedrooms field: custom.Beds is dropped.
  } else {
    if (w.name !== undefined) {
      const [first = "", ...rest] = w.name.trim().split(/\s+/);
      r.first_name = first;
      r.last_name = rest.join(" ");
    }
    if (w.phone !== undefined) r.phone_no = w.phone;
    if (w.status !== undefined) r.lead_status = w.status;
    if (w.custom?.Budget !== undefined) r.budget_aed = w.custom.Budget;
    if (w.custom?.Location !== undefined) r.preferred_area = w.custom.Location;
    if (w.custom?.Beds !== undefined) r.bedrooms = w.custom.Beds;
  }
}
