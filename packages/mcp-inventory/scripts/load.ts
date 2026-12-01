/** pnpm db:load — upsert data/agency.json and data/listings.json into Postgres (idempotent). */
import { connectDb } from "../src/db.js";
import { loadSeed } from "../src/seed.js";
import { databaseUrl, loadAgency, loadListings } from "./env.js";

const sql = connectDb(databaseUrl(), { max: 1 });
try {
  const r = await loadSeed(sql, loadAgency(), loadListings());
  console.log(`Loaded 1 agency, ${r.agents} agents, ${r.listings} listings.`);
} finally {
  await sql.end();
}
