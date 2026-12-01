import type { ListingSearch } from "./schemas.js";

/**
 * Listing ranking after hard filters (D16, D21). One implementation for every inventory
 * (in-memory and Postgres), so they rank identically.
 *
 * 1. Price band: floor((top - price) / (PRICE_BAND_SHARE * cap)), where top is the highest
 *    surviving price. Only when there is a budget cap.
 * 2. Similarity bucket: floor((topScore - score) / SIMILARITY_BUCKET), where topScore is the best
 *    surviving score. Only when similarity scores are given (a soft query was embedded).
 * 3. availableFrom closest to moveInDate. Listings without a date come after dated ones.
 * 4. Price: closest to the cap when there is one, otherwise cheapest first.
 * 5. Listing id, for a stable order.
 */

/** Listings within 5% of the cap of each other count as equally priced (D16). */
export const PRICE_BAND_SHARE = 0.05;
/** Similarity scores within this distance of the top score count as equally good matches (D21). */
export const SIMILARITY_BUCKET = 0.05;

export type Rankable = { id: string; priceAed: number; availableFrom: string | null };

export function rankListings<T extends Rankable>(items: readonly T[], search: Pick<ListingSearch, "priceMaxAed" | "moveInDate">, similarity?: ReadonlyMap<string, number>): T[] {
  const cap = search.priceMaxAed;
  const topPrice = items.reduce((max, l) => Math.max(max, l.priceAed), 0);
  const scores = similarity && similarity.size > 0 ? similarity : null;
  const topScore = scores ? Math.max(...items.map((l) => scores.get(l.id) ?? Number.NEGATIVE_INFINITY)) : 0;

  const priceBand = (l: T) => (cap === null ? 0 : Math.floor((topPrice - l.priceAed) / (PRICE_BAND_SHARE * cap) + 1e-9));
  const simBucket = (l: T) => {
    if (!scores) return 0;
    const s = scores.get(l.id);
    return s === undefined ? Number.POSITIVE_INFINITY : Math.floor((topScore - s) / SIMILARITY_BUCKET + 1e-9);
  };
  const dateDistance = (l: T) =>
    search.moveInDate === null || l.availableFrom === null ? Number.POSITIVE_INFINITY : Math.abs(Date.parse(l.availableFrom) - Date.parse(search.moveInDate));

  const cmp = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
  return [...items].sort(
    (a, b) =>
      cmp(priceBand(a), priceBand(b)) ||
      cmp(simBucket(a), simBucket(b)) ||
      (search.moveInDate !== null ? cmp(dateDistance(a), dateDistance(b)) : 0) ||
      (cap !== null ? b.priceAed - a.priceAed : a.priceAed - b.priceAed) ||
      a.id.localeCompare(b.id),
  );
}

/** Length of every stored listing embedding (listings.embedding is vector(1024)). */
export const LISTING_EMBEDDING_DIMENSIONS = 1024;

/**
 * Why a search with a soft query was not soft-ranked, or null when it can be (D19): every survivor
 * needs an embedding from the query's model, with the stored dimensions.
 */
export function softRankingRefusal(query: { model: string; vector: readonly number[] }, survivorModels: readonly (string | null)[]): string | null {
  if (query.vector.length !== LISTING_EMBEDDING_DIMENSIONS) {
    return `not soft-ranked: the query embedding has ${query.vector.length} dimensions, listings use ${LISTING_EMBEDDING_DIMENSIONS}`;
  }
  const missing = survivorModels.filter((m) => m !== query.model).length;
  return missing === 0 ? null : `not soft-ranked: ${missing} of ${survivorModels.length} listings have no ${query.model} embedding`;
}

/** Cosine similarity of two vectors of the same length. */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
