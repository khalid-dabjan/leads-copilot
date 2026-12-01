import { createFakeEmbedder, createInMemoryInventory, listingEmbeddingHash, listingEmbeddingText } from "@lead-copilot/agent";
import { ListingSearch, type Listing } from "@lead-copilot/shared";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import { seedListings } from "../test/seed-data.js";
import { connectDb } from "./db.js";
import { staleEmbeddings, storeEmbeddings } from "./embeddings-store.js";
import { createPgInventory } from "./repo.js";

const url = inject("testDatabaseUrl");
const skipReason = inject("skipReason");
if (skipReason) console.warn(`Skipping Postgres tests: ${skipReason}`);

describe.skipIf(!url)("Postgres inventory", () => {
  const sql = connectDb(url ?? "postgres://unused", { max: 4 });
  const pg = createPgInventory(sql);
  const memory = createInMemoryInventory(seedListings);
  afterAll(() => sql.end());

  const find = async (inv: typeof pg, s: z.input<typeof ListingSearch>) => (await inv.searchListings({ search: ListingSearch.parse(s), queryEmbedding: null })).listings;

  it("gets a listing by id or reference, any case and any status", async () => {
    expect((await pg.getListing("DNC-R-JVC-080"))?.id).toBe("lst_0133");
    expect((await pg.getListing("dnc-r-jvc-080"))?.id).toBe("lst_0133");
    expect(await pg.getListing("lst_0111")).toMatchObject({ reference: "DNC-R-BAR-065", status: "reserved" });
    expect(await pg.getListing("nope")).toBeNull();
  });

  it("returns listings in the shared Listing shape (numbers and ISO dates, not strings and Dates)", async () => {
    const fromDb = await pg.getListing("lst_0151");
    expect(fromDb).toEqual(seedListings.find((l) => l.id === "lst_0151"));
  });

  it("lists the same communities and buildings as the seed", async () => {
    expect(await pg.listCommunities()).toEqual(await memory.listCommunities());
    expect(await pg.listBuildings()).toEqual(await memory.listBuildings());
  });

  it("never returns a non-active listing", async () => {
    const statuses = new Map(seedListings.map((l) => [l.id, l.status]));
    for (const purpose of ["rent", "sale"] as const) {
      for (const l of await find(pg, { purpose, limit: 10 })) expect(statuses.get(l.id)).toBe("active");
    }
  });

  it("matches the in-memory inventory on the starter cases", async () => {
    const s = { purpose: "rent" as const, communities: ["Arabian Ranches"], bedroomsMin: 3, bedroomsMax: 3, priceMaxAed: 240_000, petsAllowed: true, availableBy: "2027-02-28", moveInDate: "2027-02-28" };
    expect((await find(pg, s)).map((l) => l.id)).toEqual(["lst_0151", "lst_0082", "lst_0126"]);
  });

  it("parity: 200 random searches give exactly the same results as the in-memory inventory", async () => {
    const searches = randomSearches(seedListings, 200, 20261201);
    let nonEmpty = 0;
    for (const s of searches) {
      const [a, b] = await Promise.all([find(pg, s), find(memory, s)]);
      expect(a, JSON.stringify(s)).toEqual(b);
      if (a.length > 0) nonEmpty++;
    }
    // Make sure the parity test is not mostly comparing empty lists (this seed gives 90 of 200).
    expect(nonEmpty).toBeGreaterThanOrEqual(75);
  });
});

describe.skipIf(!url)("Postgres soft ranking", () => {
  const sql = connectDb(url ?? "postgres://unused", { max: 4 });
  const pg = createPgInventory(sql);
  const fake = createFakeEmbedder();
  let memory: ReturnType<typeof createInMemoryInventory>;
  afterAll(() => sql.end());

  beforeAll(async () => {
    const texts = seedListings.map(listingEmbeddingText);
    const { vectors } = await fake.embed(texts, "document");
    await storeEmbeddings(
      sql,
      seedListings.map((l, i) => ({ id: l.id, model: fake.model, inputHash: listingEmbeddingHash(l), vector: vectors[i] ?? [] })),
    );
    // pgvector stores float4: give the in-memory side the same rounded vectors.
    memory = createInMemoryInventory(seedListings, {
      embeddings: new Map(seedListings.map((l, i) => [l.id, { model: fake.model, vector: (vectors[i] ?? []).map(Math.fround) }])),
    });
  });

  const query = async (text: string) => ({ model: fake.model, vector: (await fake.embed([text], "query")).vectors[0] ?? [] });

  it("reports nothing stale once every listing has a current embedding", async () => {
    const hashes = new Map(seedListings.map((l) => [l.id, listingEmbeddingHash(l)]));
    expect(await staleEmbeddings(sql, fake.model, hashes)).toEqual([]);
    expect((await staleEmbeddings(sql, "voyage-4", hashes)).length).toBe(seedListings.length);
    const changed = new Map(hashes).set("lst_0001", "different");
    expect(await staleEmbeddings(sql, fake.model, changed)).toEqual(["lst_0001"]);
  });

  it("ranks soft queries exactly like the in-memory inventory", async () => {
    const cases: z.input<typeof ListingSearch>[] = [
      { purpose: "rent", communities: ["Dubai Marina", "Palm Jumeirah"], softQuery: "sea view", limit: 10 },
      { purpose: "rent", communities: ["Dubai Hills Estate", "Arabian Ranches"], softQuery: "golf course view", priceMaxAed: 400_000, limit: 10 },
      { purpose: "rent", bedroomsMin: 1, bedroomsMax: 1, softQuery: "walking distance to the metro", moveInDate: "2027-02-01", limit: 10 },
      { purpose: "sale", propertyTypes: ["villa"], softQuery: "private pool", limit: 10 },
    ];
    for (const c of cases) {
      const search = ListingSearch.parse(c);
      const q = await query(search.softQuery ?? "");
      const [a, b] = await Promise.all([pg.searchListings({ search, queryEmbedding: q }), memory.searchListings({ search, queryEmbedding: q })]);
      expect(a.ranking, JSON.stringify(c)).toBe("semantic");
      expect(a.listings.map((l) => l.id), JSON.stringify(c)).toEqual(b.listings.map((l) => l.id));
    }
  });

  it("refuses to soft-rank when the query model differs from the stored model", async () => {
    const search = ListingSearch.parse({ purpose: "rent", communities: ["Dubai Marina"], softQuery: "sea view" });
    const q = { ...(await query("sea view")), model: "voyage-4" };
    const r = await pg.searchListings({ search, queryEmbedding: q });
    expect(r.ranking).toBe("default");
    expect(r.rankingNote).toMatch(/^not soft-ranked: \d+ of \d+ listings have no voyage-4 embedding$/);
    expect(r.listings).toEqual((await pg.searchListings({ search, queryEmbedding: null })).listings);
  });

  it("refuses a query vector with the wrong dimensions instead of failing in SQL", async () => {
    const search = ListingSearch.parse({ purpose: "rent", communities: ["Dubai Marina"], softQuery: "sea view" });
    const r = await pg.searchListings({ search, queryEmbedding: { model: fake.model, vector: [1, 2, 3] } });
    expect(r).toMatchObject({ ranking: "default", rankingNote: "not soft-ranked: the query embedding has 3 dimensions, listings use 1024" });
  });
});

/** Deterministic pseudo-random searches that exercise every hard filter. */
function randomSearches(listings: Listing[], n: number, seed: number): z.input<typeof ListingSearch>[] {
  let state = seed;
  const rand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
  const maybe = <T>(p: number, v: () => T): T | null => (rand() < p ? v() : null);
  const communities = [...new Set(listings.map((l) => l.community))];
  const dates = ["2026-12-15", "2027-01-01", "2027-01-31", "2027-02-28", "2027-03-31"];

  return Array.from({ length: n }, () => {
    const purpose = pick(["rent", "sale"] as const);
    const pool = listings.filter((l) => l.purpose === purpose);
    const prices = pool.map((l) => l.priceAed).sort((a, b) => a - b);
    const beds = maybe(0.6, () => pick([0, 1, 2, 3, 4, 5]));
    return {
      purpose,
      communities: rand() < 0.6 ? [pick(communities), ...(rand() < 0.2 ? [pick(communities).toUpperCase()] : [])] : [],
      propertyTypes: rand() < 0.2 ? [pick(["apartment", "villa", "townhouse", "penthouse"] as const)] : [],
      bedroomsMin: beds,
      bedroomsMax: beds !== null && rand() < 0.5 ? beds + Math.floor(rand() * 2) : null,
      priceMinAed: maybe(0.15, () => pick(prices)),
      priceMaxAed: maybe(0.7, () => pick(prices)),
      completionStatus: maybe(0.2, () => pick(["ready", "off_plan"] as const)),
      furnished: maybe(0.2, () => rand() < 0.5),
      petsAllowed: maybe(0.2, () => rand() < 0.5),
      nearMetro: maybe(0.2, () => rand() < 0.5),
      availableBy: purpose === "rent" ? maybe(0.4, () => pick(dates)) : null,
      moveInDate: maybe(0.5, () => pick(dates)),
      limit: 1 + Math.floor(rand() * 10),
    };
  });
}
