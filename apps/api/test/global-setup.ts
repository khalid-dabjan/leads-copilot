import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { connectDb, loadSeed, migrate } from "@lead-copilot/mcp-inventory";
import { Agency, Listing } from "@lead-copilot/shared";
import type { TestProject } from "vitest/node";
import { z } from "zod";

declare module "vitest" {
  export interface ProvidedContext {
    apiTestDatabaseUrl: string | null;
    apiSkipReason: string | null;
  }
}

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

/** A fresh lead_copilot_api_test database: schema, migrations, agency and listings. */
export default async function setup(project: TestProject) {
  if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));
  const base = process.env["DATABASE_URL"];
  const skip = (reason: string) => {
    project.provide("apiTestDatabaseUrl", null);
    project.provide("apiSkipReason", reason);
  };
  if (!base) return skip("DATABASE_URL is not set");
  const admin = new URL(base);
  admin.pathname = "/postgres";
  const test = new URL(base);
  test.pathname = "/lead_copilot_api_test";
  const adminSql = connectDb(admin.toString(), { max: 1 });
  try {
    await adminSql`SELECT 1`;
  } catch (err) {
    await adminSql.end({ timeout: 1 }).catch(() => {});
    return skip(`Postgres not reachable (${err instanceof Error ? err.message : String(err)}). Run: docker compose up -d`);
  }
  await adminSql.unsafe("DROP DATABASE IF EXISTS lead_copilot_api_test WITH (FORCE)");
  await adminSql.unsafe("CREATE DATABASE lead_copilot_api_test");
  await adminSql.end();
  const sql = connectDb(test.toString(), { max: 1 });
  await migrate(sql, root("db"));
  const read = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));
  await loadSeed(sql, Agency.parse(read("data/agency.json")), z.array(Listing).parse(read("data/listings.json")));
  await sql.end();
  project.provide("apiTestDatabaseUrl", test.toString());
  project.provide("apiSkipReason", null);
}
