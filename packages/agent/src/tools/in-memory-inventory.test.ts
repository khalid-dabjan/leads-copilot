import { readFileSync } from "node:fs";
import { Listing, ListingSearch } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { testListing } from "../testing/fixtures.js";
import { PRICE_BAND_SHARE, createInMemoryInventory } from "./in-memory-inventory.js";

const seed = z.array(Listing).parse(JSON.parse(readFileSync(new URL("../../../../data/listings.json", import.meta.url), "utf8")));
const inv = createInMemoryInventory(seed);
const search = (s: Partial<z.input<typeof ListingSearch>>) => find(inv, { purpose: "rent", ...s });

const mk = testListing;

/** Search with no soft query embedding and return the listings. */
async function find(inventory: ReturnType<typeof createInMemoryInventory>, s: z.input<typeof ListingSearch>) {
  return (await inventory.searchListings({ search: ListingSearch.parse(s), queryEmbedding: null })).listings;
}

describe("searchListings on the seed data (starter case expectations)", () => {
  it("rent-complete-en-001: Arabian Ranches 3+ bed, pets, up to 240k, by end of Feb", async () => {
    const r = await search({
      communities: ["Arabian Ranches"],
      bedroomsMin: 3,
      priceMaxAed: 240_000,
      petsAllowed: true,
      availableBy: "2027-02-28",
      moveInDate: "2027-02-28",
    });
    expect(r.length).toBeGreaterThanOrEqual(1);
    for (const l of r) {
      expect(l).toMatchObject({ purpose: "rent", community: "Arabian Ranches", petsAllowed: true });
      expect(l.bedrooms).toBeGreaterThanOrEqual(3);
      expect(l.priceAed).toBeLessThanOrEqual(240_000);
      expect(l.availableFrom! <= "2027-02-28").toBe(true);
    }
    // Top price 230k, 12k bands: all four matches share band 0, so the date decides.
    // lst_0151 (227k, free on 2027-02-28) beats lst_0030 (230k, free in December), which drops out of the top 3.
    expect(r[0]?.id).toBe("lst_0151");
    expect(r.map((l) => l.id)).toEqual(["lst_0151", "lst_0082", "lst_0126"]);
  });

  it("no-match-001: no 1 bed in Dubai Marina for 90k", async () => {
    expect(await search({ communities: ["Dubai Marina"], bedroomsMin: 1, bedroomsMax: 1, priceMaxAed: 90_000 })).toEqual([]);
  });

  it("rent-arabizi-001: studios in JVC or Silicon Oasis up to 50k", async () => {
    const r = await search({ communities: ["Jumeirah Village Circle", "Dubai Silicon Oasis"], bedroomsMin: 0, bedroomsMax: 0, priceMaxAed: 50_000 });
    expect(r.length).toBeGreaterThanOrEqual(1);
    for (const l of r) expect(l.bedrooms).toBe(0);
  });

  it("rent-hinglish-001: Al Barsha 2 bed near metro up to 120k", async () => {
    const r = await search({ communities: ["Al Barsha"], bedroomsMin: 2, priceMaxAed: 120_000, nearMetro: true });
    expect(r.length).toBeGreaterThanOrEqual(1);
    for (const l of r) expect(l.nearMetro).toBe(true);
  });

  it("buy-investor-offplan-001: off-plan 1 bed for sale around 1M", async () => {
    const r = await find(inv, { purpose: "sale", bedroomsMin: 1, bedroomsMax: 1, priceMaxAed: 1_100_000, completionStatus: "off_plan" });
    for (const l of r) expect(l).toMatchObject({ purpose: "sale", completionStatus: "off_plan", bedrooms: 1 });
  });

  it("never returns a non-active listing, e.g. reserved lst_0111 (DNC-R-BAR-065)", async () => {
    const r = await search({ communities: ["Al Barsha"], bedroomsMin: 2, bedroomsMax: 2, limit: 10 });
    expect(r.map((l) => l.id)).not.toContain("lst_0111");
    const everything = await Promise.all([
      find(inv, { purpose: "rent", limit: 10, priceMaxAed: 10_000_000 }),
      find(inv, { purpose: "sale", limit: 10 }),
    ]);
    const statuses = new Map(seed.map((l) => [l.id, l.status]));
    for (const l of everything.flat()) expect(statuses.get(l.id)).toBe("active");
  });

  it("applies the limit (default 3)", async () => {
    expect(await search({})).toHaveLength(3);
    expect(await search({ limit: 7 })).toHaveLength(7);
  });

  it("matches community names case-insensitively", async () => {
    const r = await search({ communities: ["arabian ranches"], limit: 10 });
    expect(r.length).toBeGreaterThan(0);
  });

  it("returns ListingCards with petsAllowed, not full listings", async () => {
    const [l] = await search({});
    expect(l).toHaveProperty("petsAllowed");
    expect(l).not.toHaveProperty("description");
    expect(l).not.toHaveProperty("status");
  });
});

describe("getListing, listCommunities, listBuildings", () => {
  it("finds by reference or id, case-insensitively, whatever the status", async () => {
    expect((await inv.getListing("DNC-R-JVC-080"))?.id).toBe("lst_0133");
    expect((await inv.getListing("dnc-r-jvc-080"))?.id).toBe("lst_0133");
    expect(await inv.getListing("lst_0111")).toMatchObject({ reference: "DNC-R-BAR-065", status: "reserved" });
    expect(await inv.getListing("DNC-R-XXX-999")).toBeNull();
  });

  it("lists the 15 canonical communities and every building", async () => {
    const communities = await inv.listCommunities();
    expect(communities).toHaveLength(15);
    expect(communities).toContain("Jumeirah Village Circle");
    expect(await inv.listBuildings()).toContain("Solace Terraces, Street 7");
  });
});

describe("ranking", () => {
  // Cap 120k, so a band is 6k wide. The top surviving price is 119k, so band 0 is 113,001 to 119,000.
  const ranked = createInMemoryInventory([
    mk("t_001", 100_000, "2027-01-01"), // band 3
    mk("t_002", 119_000, "2027-03-01"), // band 0, late
    mk("t_003", 125_000, "2027-01-15"), // over the cap
    mk("t_004", 115_000, "2027-01-20"), // band 0, early
    mk("t_005", 110_000, null), // band 1
    mk("t_006", 119_000, "2027-01-01", { status: "reserved" }),
    mk("t_007", 113_000, "2027-01-25"), // band 1 (exactly 6k below the top), exact move-in date
  ]);
  const ids = async (s: Partial<z.input<typeof ListingSearch>>) =>
    (await find(ranked, { purpose: "rent", limit: 10, ...s })).map((l) => l.id);

  it("uses a 5% band", () => {
    expect(PRICE_BAND_SHARE).toBe(0.05);
  });

  it("ranks by band, then availability closest to move-in, then price", async () => {
    expect(await ids({ priceMaxAed: 120_000, moveInDate: "2027-01-25" })).toEqual(["t_004", "t_002", "t_007", "t_005", "t_001"]);
    expect(await ids({ priceMaxAed: 120_000, moveInDate: "2027-02-25" })).toEqual(["t_002", "t_004", "t_007", "t_005", "t_001"]);
  });

  it("lets a better date beat a small price difference, but never a lower band", async () => {
    // t_004 is 4k cheaper than t_002 yet wins on date; t_007 has the exact date but sits in band 1.
    const r = await ids({ priceMaxAed: 120_000, moveInDate: "2027-01-25" });
    expect(r.indexOf("t_004")).toBeLessThan(r.indexOf("t_002"));
    expect(r.indexOf("t_002")).toBeLessThan(r.indexOf("t_007"));
  });

  it("without a move-in date, ranks by band then price closest to the cap", async () => {
    expect(await ids({ priceMaxAed: 120_000 })).toEqual(["t_002", "t_004", "t_007", "t_005", "t_001"]);
  });

  it("without a budget, ranks by availability closest to move-in, then cheapest", async () => {
    expect(await ids({ moveInDate: "2027-01-25" })).toEqual(["t_007", "t_004", "t_003", "t_001", "t_002", "t_005"]);
  });

  it("without a budget or move-in date, is cheapest first", async () => {
    expect(await ids({})).toEqual(["t_001", "t_005", "t_007", "t_004", "t_002", "t_003"]);
  });

  it("anchors bands at the top surviving price, not the cap", async () => {
    // Cap 240k (12k bands). Anchored at the cap, 230k would be band 0 and 227k band 1.
    const inv2 = createInMemoryInventory([mk("t_030", 230_000, "2026-12-24"), mk("t_031", 227_000, "2027-02-28")]);
    const r = await find(inv2, { purpose: "rent", priceMaxAed: 240_000, moveInDate: "2027-02-28" });
    expect(r.map((l) => l.id)).toEqual(["t_031", "t_030"]);
  });

  it("puts listings with no date after dated ones in the same band", async () => {
    const tie = createInMemoryInventory([mk("t_010", 100_000, null), mk("t_011", 99_000, "2027-06-01")]);
    const r = await find(tie, { purpose: "rent", priceMaxAed: 100_000, moveInDate: "2027-01-01" });
    expect(r.map((l) => l.id)).toEqual(["t_011", "t_010"]);
  });

  it("skips the date step for sales, which have no availableFrom", async () => {
    const sales = createInMemoryInventory([
      mk("t_020", 980_000, null, { purpose: "sale", cheques: null }),
      mk("t_021", 990_000, null, { purpose: "sale", cheques: null }),
    ]);
    const r = await find(sales, { purpose: "sale", priceMaxAed: 1_000_000, moveInDate: "2027-01-01" });
    expect(r.map((l) => l.id)).toEqual(["t_021", "t_020"]);
  });

  it("treats availableBy as a hard filter and moveInDate as ranking only", async () => {
    expect(await ids({ availableBy: "2027-01-16" })).toEqual(["t_001", "t_005", "t_003"]);
    expect(await ids({ moveInDate: "2027-01-16" })).toHaveLength(6);
  });
});

describe("soft ranking with embeddings", () => {
  const listings = [mk("t_101", 100_000, null), mk("t_102", 100_000, null), mk("t_103", 100_000, null)];
  const vec = (x: number, y: number) => [x, y, ...new Array<number>(1022).fill(0)];
  const embeddings = new Map([
    ["t_101", { model: "m1", vector: vec(1, 0) }],
    ["t_102", { model: "m1", vector: vec(0, 1) }],
    ["t_103", { model: "m1", vector: vec(0.7, 0.7) }],
  ]);
  const search = ListingSearch.parse({ purpose: "rent", priceMaxAed: 100_000, softQuery: "sea view", limit: 10 });

  it("orders by similarity to the query embedding", async () => {
    const r = await createInMemoryInventory(listings, { embeddings }).searchListings({ search, queryEmbedding: { model: "m1", vector: vec(0, 1) } });
    expect(r.ranking).toBe("semantic");
    expect(r.listings.map((l) => l.id)).toEqual(["t_102", "t_103", "t_101"]);
  });

  it("refuses to soft-rank when the query model differs from the stored model", async () => {
    const r = await createInMemoryInventory(listings, { embeddings }).searchListings({ search, queryEmbedding: { model: "m2", vector: vec(0, 1) } });
    expect(r.ranking).toBe("default");
    expect(r.rankingNote).toContain("3 of 3 listings have no m2 embedding");
    expect(r.listings.map((l) => l.id)).toEqual(["t_101", "t_102", "t_103"]);
  });

  it("refuses when any survivor has no embedding", async () => {
    const partial = new Map([...embeddings].filter(([id]) => id !== "t_103"));
    const r = await createInMemoryInventory(listings, { embeddings: partial }).searchListings({ search, queryEmbedding: { model: "m1", vector: vec(0, 1) } });
    expect(r.ranking).toBe("default");
  });

  it("refuses a query embedding with the wrong dimensions", async () => {
    const r = await createInMemoryInventory(listings, { embeddings }).searchListings({ search, queryEmbedding: { model: "m1", vector: [0, 1] } });
    expect(r).toMatchObject({ ranking: "default", rankingNote: "not soft-ranked: the query embedding has 2 dimensions, listings use 1024" });
  });

  it("ignores a query embedding when the search has no soft query", async () => {
    const r = await createInMemoryInventory(listings, { embeddings }).searchListings({ search: { ...search, softQuery: null }, queryEmbedding: { model: "m1", vector: vec(0, 1) } });
    expect(r).toMatchObject({ ranking: "default", rankingNote: null });
  });
});
