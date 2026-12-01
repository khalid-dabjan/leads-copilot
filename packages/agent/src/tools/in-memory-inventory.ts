import { ListingCard, ListingSearch, type Listing } from "@lead-copilot/shared";
import type { InventoryTools } from "./tools.js";

/**
 * Width of a price band as a share of the budget cap. Listings within the same band count as
 * equally priced, so availability decides between them (D16).
 */
export const PRICE_BAND_SHARE = 0.05;

/**
 * In-memory inventory over seed listings (M1). The caller loads the listings; this stays pure.
 *
 * Ranking, after hard filters (D16):
 * 1. Price band: floor((top - price) / (PRICE_BAND_SHARE * cap)), lower band first, where `top` is the
 *    highest price that passed the filters. Anchoring at the best match (not at the cap) means the
 *    best option and its near neighbours always share band 0.
 * 2. Within a band, `availableFrom` closest to `moveInDate`. Sales have no `availableFrom`, so this step does nothing for them.
 * 3. Price closest to the cap.
 * 4. Listing id, so results are deterministic.
 * No `moveInDate`: band, then price. No cap: availability, then cheapest first.
 * `softQuery` is ignored until M2 adds embeddings.
 */
export function createInMemoryInventory(listings: Listing[]): InventoryTools {
  const all = [...listings];

  return {
    async searchListings(input) {
      const s = ListingSearch.parse(input);
      const results = all.filter((l) => l.status === "active" && passesHardFilters(l, s));
      const top = results.reduce((max, l) => Math.max(max, l.priceAed), 0);
      results.sort((a, b) => compare(a, b, s, top));
      return results.slice(0, s.limit).map((l) => ListingCard.parse(l));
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

function passesHardFilters(l: Listing, s: ListingSearch): boolean {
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

function compare(a: Listing, b: Listing, s: ListingSearch, top: number): number {
  const cap = s.priceMaxAed;
  if (cap !== null) {
    const byBand = priceBand(a.priceAed, top, cap) - priceBand(b.priceAed, top, cap);
    if (byBand !== 0) return byBand;
  }
  if (s.moveInDate !== null) {
    const byDate = dateDistance(a.availableFrom, s.moveInDate) - dateDistance(b.availableFrom, s.moveInDate);
    if (byDate !== 0 && !Number.isNaN(byDate)) return byDate;
  }
  // With a cap: closest to it (most expensive) first. Without one: cheapest first.
  const byPrice = cap !== null ? b.priceAed - a.priceAed : a.priceAed - b.priceAed;
  if (byPrice !== 0) return byPrice;
  return a.id.localeCompare(b.id);
}

/** Band width comes from the cap (5% of what the lead can spend); the anchor is the top surviving price. */
function priceBand(price: number, top: number, cap: number): number {
  return Math.floor((top - price) / (PRICE_BAND_SHARE * cap));
}

function dateDistance(date: string | null, target: string): number {
  if (date === null) return Number.POSITIVE_INFINITY;
  return Math.abs(Date.parse(date) - Date.parse(target));
}
