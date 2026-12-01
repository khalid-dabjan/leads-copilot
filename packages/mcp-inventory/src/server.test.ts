import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpToolError, callTool, createInMemoryInventory, createMcpInventory } from "@lead-copilot/agent";
import { InventorySearchResult, ListingSearch } from "@lead-copilot/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedListings } from "../test/seed-data.js";
import { createInventoryServer, describeError } from "./server.js";

/** MCP round trip without Postgres: the server runs over the in-memory backend. */
describe("mcp-inventory server", () => {
  const backend = createInMemoryInventory(seedListings);
  const client = new Client({ name: "test", version: "0" });
  const inventory = createMcpInventory(client);

  beforeAll(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createInventoryServer(backend).connect(serverTransport);
    await client.connect(clientTransport);
  });
  afterAll(() => client.close());

  it("lists the four tools with input and output schemas", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_listing", "list_buildings", "list_communities", "search_listings"]);
    for (const t of tools) expect(t.outputSchema).toBeDefined();
  });

  it("returns the same search results as calling the backend directly", async () => {
    const input = { search: ListingSearch.parse({ purpose: "rent", communities: ["Jumeirah Village Circle"], bedroomsMin: 2, bedroomsMax: 2, priceMaxAed: 137_500 }), queryEmbedding: null };
    expect(await inventory.searchListings(input)).toEqual(await backend.searchListings(input));
  });

  it("gets listings, communities and buildings", async () => {
    expect((await inventory.getListing("DNC-R-BAR-065"))?.status).toBe("reserved");
    expect(await inventory.getListing("missing")).toBeNull();
    expect(await inventory.listCommunities()).toHaveLength(15);
    expect(await inventory.listBuildings()).toContain("Solace Terraces, Street 7");
  });

  it("reports invalid input from the server as an McpToolError", async () => {
    const call = callTool(client, "search_listings", { search: { purpose: "lease" }, queryEmbedding: null }, InventorySearchResult);
    await expect(call).rejects.toBeInstanceOf(McpToolError);
    await expect(call).rejects.toThrow(/search\.purpose/);
  });
});

describe("backend failures", () => {
  it("come back as a tool error with a readable message", async () => {
    const failing = { ...createInMemoryInventory(seedListings), listCommunities: async () => Promise.reject(Object.assign(new AggregateError([Object.assign(new Error(""), { code: "ECONNREFUSED" })]), {})) };
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createInventoryServer(failing).connect(b);
    await client.connect(a);
    await expect(createMcpInventory(client).listCommunities()).rejects.toThrow("list_communities failed: ECONNREFUSED");
    await client.close();
  });

  it("describeError prefers the message, then the code", () => {
    expect(describeError(new Error("boom"))).toBe("boom");
    expect(describeError(Object.assign(new Error(""), { code: "ECONNREFUSED" }))).toBe("ECONNREFUSED");
    expect(describeError("x")).toBe("x");
  });
});
