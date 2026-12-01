import { InventorySearchResult, Listing, SearchListingsInput } from "@lead-copilot/shared";
import { z } from "zod";
import { callTool, type McpToolCaller } from "./mcp-client.js";
import type { InventoryTools } from "./tools.js";

/** InventoryTools over the mcp-inventory server (D5). The MCP client is injected by the caller. */
export function createMcpInventory(client: McpToolCaller): InventoryTools {
  return {
    searchListings: (input) => callTool(client, "search_listings", SearchListingsInput.parse(input), InventorySearchResult),
    getListing: async (idOrRef) => (await callTool(client, "get_listing", { idOrRef }, z.object({ listing: Listing.nullable() }))).listing,
    listCommunities: async () => (await callTool(client, "list_communities", {}, z.object({ communities: z.array(z.string()) }))).communities,
    listBuildings: async () => (await callTool(client, "list_buildings", {}, z.object({ buildings: z.array(z.string()) }))).buildings,
  };
}
