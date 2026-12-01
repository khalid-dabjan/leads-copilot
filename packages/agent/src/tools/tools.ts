import type { InventorySearchResult, Listing, SearchListingsInput } from "@lead-copilot/shared";

/**
 * Inventory tools the agent depends on. Same contract as the `mcp-inventory` server
 * (`search_listings`, `get_listing`, `list_communities`, `list_buildings`).
 * The in-memory implementation serves tests and `--inventory memory`; the MCP client serves the rest.
 */
export type InventoryTools = {
  /** Hard filters, active listings only, ranked with the shared rankListings (D16, D21). */
  searchListings(input: SearchListingsInput): Promise<InventorySearchResult>;
  /** Lookup by id or reference, any status, so the agent can tell a lead a listing is reserved. */
  getListing(idOrRef: string): Promise<Listing | null>;
  /** Canonical community names, for the extractor to map "JVC" to "Jumeirah Village Circle". */
  listCommunities(): Promise<string[]>;
  /** Every building name, for the guardrail that catches uncited buildings in a draft. */
  listBuildings(): Promise<string[]>;
};
