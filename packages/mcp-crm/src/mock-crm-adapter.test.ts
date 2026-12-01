import { createMockCrm } from "@lead-copilot/mock-crm";
import { LeadProfile, type CrmLead } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { seedRecords } from "../test/seed.js";
import { createMockCrmAdapter } from "./mock-crm-adapter.js";

const BASE = "http://crm.test";

function setup(seed: unknown[] = seedRecords) {
  const crm = createMockCrm(seed, { now: () => new Date("2026-12-01T09:00:00Z") });
  let requests = 0;
  const adapter = createMockCrmAdapter({
    baseUrl: BASE,
    communities: ["Arabian Ranches", "Dubai Marina", "Mirdif"],
    fetch: async (url, init) => {
      requests++;
      return crm.app.request(url, init);
    },
  });
  return { crm, adapter, requests: () => requests };
}

const lead = (over: Partial<CrmLead> = {}, profile: Partial<LeadProfile> = {}): CrmLead => ({
  externalId: null,
  fullName: "Emily",
  phoneE164: "+971501110001",
  email: null,
  status: "contacted",
  assignedAgentId: null,
  profile: LeadProfile.parse({ intent: "rent", communities: ["Arabian Ranches"], bedroomsMin: 3, budgetMaxAed: 240_000, ...profile }),
  summary: "Wants to rent a 3-bedroom in Arabian Ranches. Budget up to AED 240,000.",
  lastContactAt: "2026-12-01T09:00:00Z",
  ...over,
});

const recC = (contactId: number, phone: string, extra: Record<string, unknown> = {}) => ({
  contactId,
  name: `Contact ${contactId}`,
  phone,
  status: "New",
  createdOn: "June 1, 2025",
  custom: {},
  ...extra,
});

describe("findContact", () => {
  it("finds a contact from any phone format and merges its duplicate records", async () => {
    const { adapter } = setup();
    for (const phone of ["+971554620595", "055 462 0595", "00971554620595"]) {
      const c = await adapter.findContact(phone);
      expect(c).toMatchObject({ externalId: "c_71051c66", duplicateIds: ["3019"], phoneE164: "+971554620595" });
    }
  });

  it("confirms by full E.164: two countries sharing the last 9 digits are different contacts", async () => {
    const { adapter } = setup([recC(1, "+971 50 123 4567"), recC(2, "+44 7501 234567")]);
    expect(await adapter.findContact("+971501234567")).toMatchObject({ externalId: "1", duplicateIds: [] });
    expect(await adapter.findContact("+447501234567")).toMatchObject({ externalId: "2", duplicateIds: [] });
  });

  it("reads every page of search results", async () => {
    const formats = (i: number) => (i % 3 === 0 ? "050 999 8877" : i % 3 === 1 ? "+971-50-9998877" : "00971509998877");
    const { adapter, requests } = setup(Array.from({ length: 25 }, (_, i) => recC(i + 1, formats(i))));
    const c = await adapter.findContact("+971509998877");
    expect(c?.duplicateIds).toHaveLength(24);
    expect(requests()).toBe(2);
  });

  it("never matches a junk record", async () => {
    const junk = { ID: "C-1013", "Full Name": "test test", Mobile: "123", Email: "", Status: "", Created: "", Budget: "", Area: "", Notes: "" };
    const { adapter } = setup([junk, recC(1, "+971 50 123 4567")]);
    expect(await adapter.findContact("+971501234567")).toMatchObject({ externalId: "1", valid: true });
    await expect(adapter.findContact("123")).rejects.toThrow("not a phone number");
  });

  it("returns null for an unknown number", async () => {
    expect(await setup().adapter.findContact("+971500000000")).toBeNull();
  });
});

describe("upsertLead", () => {
  it("creates a contact once, then patches it instead of duplicating", async () => {
    const { adapter, crm } = setup();
    const first = await adapter.upsertLead(lead());
    expect(first).toMatchObject({ created: true, statusWritten: "contacted", droppedFields: [] });
    expect(crm.records()).toHaveLength(61);
    const stored = await adapter.findContact("+971501110001");
    expect(stored).toMatchObject({ fullName: "Emily", budgetAed: 240_000, bedrooms: 3, communities: ["Arabian Ranches"], status: "contacted" });

    const second = await adapter.upsertLead(lead({ status: "qualified" }, { budgetMaxAed: 250_000 }));
    expect(second).toMatchObject({ externalId: first.externalId, created: false, statusWritten: "qualified" });
    expect(crm.records()).toHaveLength(61);
    expect((await adapter.findContact("+971501110001"))?.budgetAed).toBe(250_000);
  });

  it("adds the summary note only when it changed", async () => {
    const { adapter, crm } = setup();
    expect((await adapter.upsertLead(lead())).notesAdded).toBe(1);
    expect((await adapter.upsertLead(lead())).notesAdded).toBe(0);
    expect(crm.notes()).toHaveLength(1);
    expect((await adapter.upsertLead(lead({ summary: "Now also wants a garden." }))).notesAdded).toBe(1);
    expect(crm.notes()).toHaveLength(2);
    expect(crm.notes()[1]?.text).toMatch(/^Now also wants a garden\.\n\n\[lead-copilot:summary:[0-9a-f]{12}\]$/);
  });

  it("keeps fields a Title Case record cannot store in a note, once", async () => {
    const titleCase = { ID: "C-9001", "Full Name": "Omar Khalil", Mobile: "055 111 2233", Email: "", Status: "New", Created: "01/06/2025", Budget: "", Area: "", Notes: "" };
    const { adapter, crm } = setup([titleCase]);
    const l = lead({ phoneE164: "+971551112233", fullName: "Omar" }, { bedroomsMin: 3, communities: ["Dubai Marina"], budgetMaxAed: 120_000 });

    const r = await adapter.upsertLead(l);
    expect(r).toMatchObject({ externalId: "C-9001", created: false, droppedFields: ["Bedrooms: 3 bed"] });
    // The shape stored what it could...
    expect(crm.records()[0]).toMatchObject({ Budget: "AED 120,000", Area: "Dubai Marina", Status: "Follow up", "Full Name": "Omar Khalil" });
    // ...and the bedrooms went into a note.
    const fieldsNote = crm.notes().find((n) => n.text.includes("[lead-copilot:fields:"));
    expect(fieldsNote?.text).toContain("- Bedrooms: 3 bed");

    const again = await adapter.upsertLead(l);
    expect(again).toMatchObject({ droppedFields: ["Bedrooms: 3 bed"], notesAdded: 0 });
    expect(crm.notes().filter((n) => n.text.includes("[lead-copilot:fields:"))).toHaveLength(1);
  });

  it("never moves the CRM status backwards, and never renames a contact", async () => {
    const { adapter, crm } = setup();
    // Hassan's primary record says HOT (qualified); the agent only knows he was contacted.
    const r = await adapter.upsertLead(lead({ phoneE164: "+971554620595", fullName: "H.", status: "contacted" }, { communities: ["Dubai Marina"], bedroomsMin: 1, budgetMaxAed: 65_000 }));
    expect(r.statusWritten).toBe("qualified");
    const primary = crm.records().find((x) => "id" in x && x.id === "c_71051c66");
    expect(primary).toMatchObject({ lead_status: "HOT", first_name: "Hassan", last_name: "Morgan" });
  });
});
