import {
  ListingCard,
  ListingSearch,
  SearchListingsInput,
  cosineSimilarity,
  rankListings,
  type InventorySearchResult,
  type Listing,
  type QueryEmbedding,
} from "@lead-copilot/shared";
import type { InventoryTools } from "./tools.js";

export { PRICE_BAND_SHARE } from "@lead-copilot/shared";

export type ListingEmbedding = { model: string; vector: number[] };

/**
 * In-memory inventory over seed listings. The caller loads the listings (and, for soft-ranking
 * tests, their embeddings); this stays pure. Ranking is the shared rankListings, like Postgres.
 */
export function createInMemoryInventory(listings: Listing[], options: { embeddings?: ReadonlyMap<string, ListingEmbedding> } = {}): InventoryTools {
  const all = [...listings];

  return {
    async searchListings(input) {
      const { search, queryEmbedding } = SearchListingsInput.parse(input);
      const survivors = all.filter((l) => l.status === "active" && passesHardFilters(l, search));
      const soft = similarityFor(survivors, search, queryEmbedding, options.embeddings);
      const ranked = rankListings(survivors, search, soft.scores ?? undefined);
      const result: InventorySearchResult = {
        listings: ranked.slice(0, search.limit).map((l) => ListingCard.parse(l)),
        ranking: soft.scores ? "semantic" : "default",
        rankingNote: soft.note,
      };
      return result;
    },

    async getListing(idOrRef) {
      const key = idOrRef.trim().toLowerCase();
      return all.find((l) => l.id.toLowerCase() === key || l.reference.toLowerCase() === key) ?? null;
    },

    async listCommunities() {
      return [...new Set(all.map((l) => l.community))].sort();
    },

    async listBuildings() {
      return [...new Set(all.map((l) => l.building))].sort();
    },
  };
}

/**
 * Similarity scores for the survivors, or a note saying why there are none. Soft ranking is refused
 * when any survivor lacks an embedding from the query's model (D19).
 */
export function similarityFor(
  survivors: Listing[],
  search: ListingSearch,
  query: QueryEmbedding | null,
  embeddings: ReadonlyMap<string, ListingEmbedding> | undefined,
): { scores: Map<string, number> | null; note: string | null } {
  if (search.softQuery === null || query === null) return { scores: null, note: null };
  if (survivors.length === 0) return { scores: null, note: null };
  const mismatched = survivors.filter((l) => embeddings?.get(l.id)?.model !== query.model);
  if (mismatched.length > 0) {
    return { scores: null, note: `not soft-ranked: ${mismatched.length} of ${survivors.length} listings have no ${query.model} embedding` };
  }
  return { scores: new Map(survivors.map((l) => [l.id, cosineSimilarity(query.vector, embeddings?.get(l.id)?.vector ?? [])])), note: null };
}

export function passesHardFilters(l: Listing, s: ListingSearch): boolean {
  if (l.purpose !== s.purpose) return false;
  if (s.communities.length > 0) {
    const wanted = new Set(s.communities.map((c) => c.toLowerCase()));
    if (!wanted.has(l.community.toLowerCase())) return false;
  }
  if (s.propertyTypes.length > 0 && !s.propertyTypes.includes(l.propertyType)) return false;
  if (s.bedroomsMin !== null && l.bedrooms < s.bedroomsMin) return false;
  if (s.bedroomsMax !== null && l.bedrooms > s.bedroomsMax) return false;
  if (s.priceMinAed !== null && l.priceAed < s.priceMinAed) return false;
  if (s.priceMaxAed !== null && l.priceAed > s.priceMaxAed) return false;
  if (s.completionStatus !== null && l.completionStatus !== s.completionStatus) return false;
  if (s.furnished !== null && l.furnished !== s.furnished) return false;
  if (s.petsAllowed !== null && l.petsAllowed !== s.petsAllowed) return false;
  if (s.nearMetro !== null && l.nearMetro !== s.nearMetro) return false;
  // No availableFrom means no move-in date is attached (sales); it does not fail the filter.
  if (s.availableBy !== null && l.availableFrom !== null && l.availableFrom > s.availableBy) return false;
  return true;
}
