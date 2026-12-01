import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildCrmLead, createMcpCrm } from "@lead-copilot/agent";
import { createMockCrm } from "@lead-copilot/mock-crm";
import { LeadProfile } from "@lead-copilot/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedRecords } from "../test/seed.js";
import { createMockCrmAdapter } from "./mock-crm-adapter.js";
import { createCrmServer } from "./server.js";

describe("mcp-crm over MCP", () => {
  const crm = createMockCrm(seedRecords, { now: () => new Date("2026-12-01T09:00:00Z") });
  const adapter = createMockCrmAdapter({ baseUrl: "http://crm.test", fetch: async (url, init) => crm.app.request(url, init), communities: ["Arabian Ranches"] });
  const client = new Client({ name: "test", version: "0" });
  const tools = createMcpCrm(client);

  beforeAll(async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createCrmServer(adapter).connect(b);
    await client.connect(a);
  });
  afterAll(() => client.close());

  it("lists the three tools with output schemas", async () => {
    const { tools: list } = await client.listTools();
    expect(list.map((t) => t.name).sort()).toEqual(["add_note", "find_contact", "list_notes", "upsert_lead"]);
    for (const t of list) expect(t.outputSchema).toBeDefined();
  });

  it("finds a merged contact", async () => {
    expect(await tools.findContact("055 462 0595")).toMatchObject({ externalId: "c_71051c66", duplicateIds: ["3019"] });
  });

  it("upserts a lead built by the agent, idempotently", async () => {
    const profile = LeadProfile.parse({ intent: "rent", communities: ["Arabian Ranches"], bedroomsMin: 3, budgetMaxAed: 240_000, moveIn: "2027-02-28" });
    const lead = buildCrmLead({ profile, phoneE164: "+971501110001", name: "Emily", lastContactAt: "2026-12-01T09:00:00Z" });
    const first = await tools.upsertLead(lead);
    expect(first).toMatchObject({ created: true, statusWritten: "qualified", notesAdded: 1 });
    const second = await tools.upsertLead(lead);
    expect(second).toMatchObject({ externalId: first.externalId, created: false, notesAdded: 0 });
    const notes = await tools.listNotes(first.externalId);
    expect(notes).toHaveLength(1);
    expect(notes[0]?.text).toContain("Wants to rent");
  });

  it("reports an unreachable CRM as a readable tool error", async () => {
    const down = createMockCrmAdapter({
      baseUrl: "http://crm.test",
      fetch: async () => {
        throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:4010"), { code: "ECONNREFUSED" }) });
      },
    });
    const c = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createCrmServer(down).connect(b);
    await c.connect(a);
    await expect(createMcpCrm(c).findContact("+971501110001")).rejects.toThrow("find_contact failed: fetch failed: connect ECONNREFUSED 127.0.0.1:4010");
    await c.close();
  });
});
