import { describe, expect, it } from "vitest";
import { PRICE_BAND_SHARE, SIMILARITY_BUCKET, cosineSimilarity, rankListings } from "./ranking.js";

const item = (id: string, priceAed: number, availableFrom: string | null) => ({ id, priceAed, availableFrom });
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("rankListings", () => {
  it("uses a 5% price band and a 0.05 similarity bucket", () => {
    expect(PRICE_BAND_SHARE).toBe(0.05);
    expect(SIMILARITY_BUCKET).toBe(0.05);
  });

  it("without similarity: band, then date, then price (D16)", () => {
    const items = [item("a", 119_000, "2027-03-01"), item("b", 115_000, "2027-01-20"), item("c", 100_000, "2027-01-25")];
    expect(ids(rankListings(items, { priceMaxAed: 120_000, moveInDate: "2027-01-25" }))).toEqual(["b", "a", "c"]);
  });

  it("with similarity: a clearly better match wins inside the price band", () => {
    const items = [item("a", 119_000, "2027-01-25"), item("b", 118_000, "2027-06-01")];
    const sim = new Map([
      ["a", 0.5],
      ["b", 0.8],
    ]);
    expect(ids(rankListings(items, { priceMaxAed: 120_000, moveInDate: "2027-01-25" }, sim))).toEqual(["b", "a"]);
  });

  it("with similarity: near-equal matches share a bucket, so the move-in date decides", () => {
    // b is a slightly better match (0.80 vs 0.77, within 0.05) but a is free on the move-in date.
    const items = [item("a", 119_000, "2027-01-25"), item("b", 118_000, "2027-06-01"), item("c", 119_500, "2027-01-25")];
    const sim = new Map([
      ["a", 0.77],
      ["b", 0.8],
      ["c", 0.7],
    ]);
    expect(ids(rankListings(items, { priceMaxAed: 120_000, moveInDate: "2027-01-25" }, sim))).toEqual(["a", "b", "c"]);
  });

  it("with similarity: price band still comes first", () => {
    const items = [item("cheap_great", 100_000, null), item("close_ok", 119_000, null)];
    const sim = new Map([
      ["cheap_great", 0.9],
      ["close_ok", 0.3],
    ]);
    expect(ids(rankListings(items, { priceMaxAed: 120_000, moveInDate: null }, sim))).toEqual(["close_ok", "cheap_great"]);
  });

  it("puts listings without a score last within their band", () => {
    const items = [item("a", 119_000, null), item("b", 119_000, null)];
    expect(ids(rankListings(items, { priceMaxAed: 120_000, moveInDate: null }, new Map([["b", 0.1]])))).toEqual(["b", "a"]);
  });

  it("without a cap: date, then cheapest", () => {
    const items = [item("a", 90_000, "2027-02-01"), item("b", 80_000, "2027-02-01"), item("c", 70_000, "2027-06-01")];
    expect(ids(rankListings(items, { priceMaxAed: null, moveInDate: "2027-02-01" }))).toEqual(["b", "a", "c"]);
  });
});

describe("cosineSimilarity", () => {
  it("is 1 for the same direction, 0 for orthogonal or zero vectors", () => {
    expect(cosineSimilarity([1, 2], [2, 4])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});
