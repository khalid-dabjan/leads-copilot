import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InventorySearchResult, Listing, ListingSearch, QueryEmbedding } from "@lead-copilot/shared";
import { z } from "zod";
import type { InventoryBackend } from "./repo.js";

export const SERVER_NAME = "lead-copilot-inventory";

/** JSON text for clients that read `content`, plus `structuredContent` validated against the output schema. */
function result<T extends Record<string, unknown>>(value: T) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
}

/** Run a handler; a backend failure becomes an MCP tool error with a readable message instead of an empty one. */
async function safely<T extends Record<string, unknown>>(name: string, fn: () => Promise<T>) {
  try {
    return result(await fn());
  } catch (err) {
    const message = describeError(err);
    console.error(`mcp-inventory: ${name} failed: ${message}`);
    return { isError: true, content: [{ type: "text" as const, text: message }] };
  }
}

/** Connection errors (AggregateError, ECONNREFUSED) often have an empty message; fall back to their code. */
export function describeError(err: unknown): string {
  if (err instanceof AggregateError && err.errors.length > 0) return describeError(err.errors[0]);
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return err.message || (typeof code === "string" ? code : err.name);
  }
  return String(err);
}

/**
 * MCP server over an inventory backend (Postgres in production, in-memory in tests).
 * Tool inputs and outputs are the shared zod schemas, so the contract cannot drift (D5).
 */
export function createInventoryServer(backend: InventoryBackend): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: "0.1.0" });

  server.registerTool(
    "search_listings",
    {
      description:
        "Search active listings. Hard constraints (purpose, community, bedrooms, budget, ...) are filters, never relaxed. Results are ranked by price band, soft-query similarity (when an embedding is given), move-in date and price.",
      inputSchema: { search: ListingSearch, queryEmbedding: QueryEmbedding.nullable() },
      outputSchema: InventorySearchResult,
    },
    async (input) => safely("search_listings", () => backend.searchListings(input)),
  );

  server.registerTool(
    "get_listing",
    {
      description: "Get one listing by id or reference, whatever its status (so a reserved listing can be reported as such).",
      inputSchema: { idOrRef: z.string() },
      outputSchema: z.object({ listing: Listing.nullable() }),
    },
    async ({ idOrRef }) => safely("get_listing", async () => ({ listing: await backend.getListing(idOrRef) })),
  );

  server.registerTool(
    "list_communities",
    { description: "Canonical community names in the inventory.", outputSchema: z.object({ communities: z.array(z.string()) }) },
    async () => safely("list_communities", async () => ({ communities: await backend.listCommunities() })),
  );

  server.registerTool(
    "list_buildings",
    { description: "Every building name in the inventory.", outputSchema: z.object({ buildings: z.array(z.string()) }) },
    async () => safely("list_buildings", async () => ({ buildings: await backend.listBuildings() })),
  );

  return server;
}
