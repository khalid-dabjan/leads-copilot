import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MockCrmListResponse, MockCrmRecord } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { PAGE_SIZE, createMockCrm, recordId } from "./app.js";

const seed = JSON.parse(readFileSync(fileURLToPath(new URL("../../../data/mock-crm-contacts.json", import.meta.url)), "utf8")) as unknown[];
const fixedNow = () => new Date("2026-12-01T09:00:00Z");

function crm() {
  const m = createMockCrm(seed, { now: fixedNow });
  const req = async (path: string, init?: { method?: string; body?: unknown }) => {
    const res = await m.app.request(path, {
      method: init?.method ?? "GET",
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body), headers: { "content-type": "application/json" } } : {}),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  return { ...m, req };
}

describe("GET /contacts", () => {
  it("pages all 60 seed records, 20 at a time, in their raw shapes", async () => {
    const { req } = crm();
    const pages = await Promise.all([1, 2, 3].map(async (p) => MockCrmListResponse.parse((await req(`/contacts?page=${p}`)).body)));
    expect(pages.map((p) => p.results.length)).toEqual([PAGE_SIZE, PAGE_SIZE, PAGE_SIZE]);
    expect(pages.map((p) => p.has_more)).toEqual([true, true, false]);
    const shapes = new Set(pages.flatMap((p) => p.results).map((r) => ("contactId" in r ? "C" : "ID" in r ? "B" : "A")));
    expect(shapes).toEqual(new Set(["A", "B", "C"]));
  });

  it("matches phones by digits, ignoring punctuation, but not by normalized number", async () => {
    const { req } = crm();
    // Hassan is stored as "055 462 0595" and "+971-55-4620595".
    const byLocalDigits = MockCrmListResponse.parse((await req("/contacts?q=554620595")).body);
    expect(byLocalDigits.results.map(recordId).sort()).toEqual(["3019", "c_71051c66"]);
    // The full international form only matches the record stored with the country code.
    const byE164 = MockCrmListResponse.parse((await req(`/contacts?q=${encodeURIComponent("+971554620595")}`)).body);
    expect(byE164.results.map(recordId)).toEqual(["3019"]);
  });

  it("matches names by case-insensitive substring", async () => {
    const { req } = crm();
    const r = MockCrmListResponse.parse((await req("/contacts?q=hassan")).body);
    expect(r.results.length).toBeGreaterThanOrEqual(2);
  });
});

describe("GET /contacts/:id", () => {
  it("finds any shape by its own id field, and 404s otherwise", async () => {
    const { req } = crm();
    for (const id of ["c_71051c66", "C-1007", "3019"]) {
      const r = await req(`/contacts/${id}`);
      expect(r.status).toBe(200);
      expect(recordId(MockCrmRecord.parse(r.body))).toBe(id);
    }
    expect((await req("/contacts/nope")).status).toBe(404);
  });
});

describe("POST /contacts", () => {
  it("creates a camelCase record with the next numeric id and a long-form date", async () => {
    const { req } = crm();
    const r = await req("/contacts", { method: "POST", body: { name: "Emily", phone: "+971501110001", status: "New", custom: { Budget: "240000", Beds: "3", Location: "Arabian Ranches" } } });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ contactId: 3027, name: "Emily", phone: "+971501110001", status: "New", createdOn: "December 1, 2026", custom: { Budget: "240000", Beds: "3", Location: "Arabian Ranches" } });
    expect((await req("/contacts/3027")).status).toBe(200);
  });

  it("rejects a body with neither name nor phone", async () => {
    const { req } = crm();
    expect((await req("/contacts", { method: "POST", body: { status: "New" } })).status).toBe(422);
  });
});

describe("PATCH /contacts/:id", () => {
  it("maps camelCase fields onto a snake_case record", async () => {
    const { req } = crm();
    const r = await req("/contacts/c_71051c66", { method: "PATCH", body: { name: "Hassan Al Morgan", status: "Viewing booked", custom: { Beds: "2BR" } } });
    expect(r.body).toMatchObject({ first_name: "Hassan", last_name: "Al Morgan", lead_status: "Viewing booked", bedrooms: "2BR" });
  });

  it("silently drops fields an older record has no place for", async () => {
    const { req } = crm();
    const before = (await req("/contacts/C-1007")).body;
    const r = await req("/contacts/C-1007", { method: "PATCH", body: { custom: { Beds: "3" } } });
    expect(r.status).toBe(200);
    expect(r.body).toEqual(before);
  });
});

describe("notes", () => {
  it("adds and lists notes for a contact", async () => {
    const { req } = crm();
    const created = await req("/contacts/3019/notes", { method: "POST", body: { text: "Wants a 1 bed in the Marina." } });
    expect(created).toMatchObject({ status: 201, body: { contactId: "3019", text: "Wants a 1 bed in the Marina.", createdOn: "December 1, 2026" } });
    expect((await req("/contacts/3019/notes")).body).toMatchObject({ results: [{ text: "Wants a 1 bed in the Marina." }] });
    expect((await req("/contacts/3019/notes", { method: "POST", body: { text: " " } })).status).toBe(422);
  });
});

describe("state", () => {
  it("does not mutate the seed it was given", async () => {
    const copy = JSON.stringify(seed);
    const { req } = crm();
    await req("/contacts/c_71051c66", { method: "PATCH", body: { status: "Lost" } });
    expect(JSON.stringify(seed)).toBe(copy);
  });
});
