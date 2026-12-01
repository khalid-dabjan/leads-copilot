import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Agency, Listing } from "@lead-copilot/shared";
import type { TestProject } from "vitest/node";
import { z } from "zod";
import { connectDb } from "../src/db.js";
import { migrate } from "../src/migrate.js";
import { loadSeed } from "../src/seed.js";

declare module "vitest" {
  export interface ProvidedContext {
    testDatabaseUrl: string | null;
    skipReason: string | null;
  }
}

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

/**
 * Rebuild lead_copilot_test from scratch (schema, migrations, seed) on the Postgres in DATABASE_URL.
 * When Postgres is not reachable, DB tests skip with the reason instead of failing.
 */
export default async function setup(project: TestProject) {
  if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));
  const base = process.env["DATABASE_URL"];
  if (!base) {
    project.provide("testDatabaseUrl", null);
    project.provide("skipReason", "DATABASE_URL is not set");
    return;
  }
  const admin = new URL(base);
  admin.pathname = "/postgres";
  const test = new URL(base);
  test.pathname = "/lead_copilot_test";

  const adminSql = connectDb(admin.toString(), { max: 1 });
  try {
    await adminSql`SELECT 1`;
  } catch (err) {
    await adminSql.end({ timeout: 1 }).catch(() => {});
    project.provide("testDatabaseUrl", null);
    project.provide("skipReason", `Postgres not reachable (${err instanceof Error ? err.message : String(err)}). Run: docker compose up -d`);
    return;
  }
  await adminSql.unsafe("DROP DATABASE IF EXISTS lead_copilot_test WITH (FORCE)");
  await adminSql.unsafe("CREATE DATABASE lead_copilot_test");
  await adminSql.end();

  const sql = connectDb(test.toString(), { max: 1 });
  await migrate(sql, root("db"));
  const read = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));
  await loadSeed(sql, Agency.parse(read("data/agency.json")), z.array(Listing).parse(read("data/listings.json")));
  await sql.end();

  project.provide("testDatabaseUrl", test.toString());
  project.provide("skipReason", null);
}
