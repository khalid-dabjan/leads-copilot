import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Agency, Listing } from "@lead-copilot/shared";
import { z } from "zod";

/** Paths and env for the db scripts. */
export const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

export function databaseUrl(): string {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");
  return url;
}

const readJson = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));
export const loadAgency = () => Agency.parse(readJson("data/agency.json"));
export const loadListings = () => z.array(Listing).parse(readJson("data/listings.json"));
