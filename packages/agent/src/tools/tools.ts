import type { Listing, ListingCard, ListingSearch } from "@lead-copilot/shared";

/**
 * Inventory tools the agent depends on. Same contract as the M2 `mcp-inventory` server
 * (`search_listings`, `get_listing`, `list_communities`, plus `list_buildings` for the guardrails).
 * M1 uses the in-memory implementation; M2 swaps in an MCP client without touching the agent.
 */
export type InventoryTools = {
  /** Hard filters only, active listings only, ranked (see in-memory-inventory.ts). */
  searchListings(search: ListingSearch): Promise<ListingCard[]>;
  /** Lookup by id or reference, any status, so the agent can tell a lead a listing is reserved. */
  getListing(idOrRef: string): Promise<Listing | null>;
  /** Canonical community names, for the extractor to map "JVC" to "Jumeirah Village Circle". */
  listCommunities(): Promise<string[]>;
  /** Every building name, for the guardrail that catches uncited buildings in a draft. */
  listBuildings(): Promise<string[]>;
};
