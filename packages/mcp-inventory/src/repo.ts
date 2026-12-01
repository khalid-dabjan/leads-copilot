import { Listing, ListingCard, SearchListingsInput, rankListings, type InventorySearchResult, type ListingSearch } from "@lead-copilot/shared";
import type { Db } from "./db.js";

/** What the MCP server exposes. Structurally the same as the agent's InventoryTools. */
export type InventoryBackend = {
  searchListings(input: SearchListingsInput): Promise<InventorySearchResult>;
  getListing(idOrRef: string): Promise<Listing | null>;
  listCommunities(): Promise<string[]>;
  listBuildings(): Promise<string[]>;
};

/** Columns as the shared Listing shape. bigint and date are cast so the driver returns numbers and ISO strings. */
const LISTING_COLUMNS = `
  id, agency_id AS "agencyId", agent_id AS "agentId", reference, purpose, property_type AS "propertyType",
  community, building, bedrooms, bathrooms, size_sqft AS "sizeSqft", price_aed::int AS "priceAed", cheques,
  furnished, completion_status AS "completionStatus", handover_quarter AS "handoverQuarter",
  to_char(available_from, 'YYYY-MM-DD') AS "availableFrom", view, amenities, near_metro AS "nearMetro",
  pets_allowed AS "petsAllowed", permit_number AS "permitNumber", description, status`;

/**
 * Inventory over Postgres. Hard filters run in SQL (D4); the survivors are ranked with the shared
 * rankListings, so results match the in-memory inventory exactly.
 */
export function createPgInventory(sql: Db): InventoryBackend {
  const columns = sql.unsafe(LISTING_COLUMNS);

  return {
    async searchListings(input) {
      const { search } = SearchListingsInput.parse(input);
      const rows = await sql`SELECT ${columns} FROM listings WHERE ${hardFilters(sql, search)}`;
      const survivors = rows.map((r) => Listing.parse(r));
      const ranked = rankListings(survivors, search);
      return {
        listings: ranked.slice(0, search.limit).map((l) => ListingCard.parse(l)),
        ranking: "default",
        rankingNote: null,
      };
    },

    async getListing(idOrRef) {
      const key = idOrRef.trim().toLowerCase();
      const rows = await sql`SELECT ${columns} FROM listings WHERE lower(id) = ${key} OR lower(reference) = ${key} LIMIT 1`;
      return rows[0] ? Listing.parse(rows[0]) : null;
    },

    async listCommunities() {
      const rows = await sql<{ community: string }[]>`SELECT DISTINCT community FROM listings ORDER BY community`;
      return rows.map((r) => r.community);
    },

    async listBuildings() {
      const rows = await sql<{ building: string }[]>`SELECT DISTINCT building FROM listings ORDER BY building`;
      return rows.map((r) => r.building);
    },
  };
}

/** Every ListingSearch hard filter as one WHERE clause. Active listings only. */
export function hardFilters(sql: Db, s: ListingSearch) {
  const parts = [sql`status = 'active'`, sql`purpose = ${s.purpose}`];
  if (s.communities.length > 0) parts.push(sql`lower(community) = ANY(${s.communities.map((c) => c.toLowerCase())}::text[])`);
  if (s.propertyTypes.length > 0) parts.push(sql`property_type = ANY(${s.propertyTypes}::text[])`);
  if (s.bedroomsMin !== null) parts.push(sql`bedrooms >= ${s.bedroomsMin}`);
  if (s.bedroomsMax !== null) parts.push(sql`bedrooms <= ${s.bedroomsMax}`);
  if (s.priceMinAed !== null) parts.push(sql`price_aed >= ${s.priceMinAed}`);
  if (s.priceMaxAed !== null) parts.push(sql`price_aed <= ${s.priceMaxAed}`);
  if (s.completionStatus !== null) parts.push(sql`completion_status = ${s.completionStatus}`);
  if (s.furnished !== null) parts.push(sql`furnished = ${s.furnished}::boolean`);
  if (s.petsAllowed !== null) parts.push(sql`pets_allowed = ${s.petsAllowed}::boolean`);
  if (s.nearMetro !== null) parts.push(sql`near_metro = ${s.nearMetro}::boolean`);
  // No available_from means no move-in date is attached (sales); it does not fail the filter.
  if (s.availableBy !== null) parts.push(sql`(available_from IS NULL OR available_from <= ${s.availableBy}::date)`);
  return parts.reduce((acc, p) => sql`${acc} AND ${p}`);
}

