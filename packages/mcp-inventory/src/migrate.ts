import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "./db.js";

/**
 * Numbered SQL migrations. db/schema.sql is the baseline ("001_schema"): docker applies it on first
 * start, and migrate() applies it itself on an empty database (tests). Later changes live in
 * db/migrations/NNN_name.sql and are applied once each, in order, in a transaction.
 */
export async function migrate(sql: Db, dbDir: string): Promise<string[]> {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const applied = new Set((await sql<{ version: string }[]>`SELECT version FROM schema_migrations`).map((r) => r.version));
  const done: string[] = [];

  if (!applied.has("001_schema")) {
    const rows = await sql<{ exists: boolean }[]>`SELECT to_regclass('public.listings') IS NOT NULL AS exists`;
    const exists = rows[0]?.exists === true;
    await sql.begin(async (tx) => {
      if (!exists) await tx.unsafe(readFileSync(join(dbDir, "schema.sql"), "utf8"));
      await tx`INSERT INTO schema_migrations (version) VALUES ('001_schema')`;
    });
    done.push(exists ? "001_schema (already present)" : "001_schema");
  }

  const dir = join(dbDir, "migrations");
  const files = readdirSync(dir)
    .filter((f) => /^\d{3}_[\w-]+\.sql$/.test(f))
    .sort();
  for (const file of files) {
    const version = file.replace(/\.sql$/, "");
    if (applied.has(version)) continue;
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(join(dir, file), "utf8"));
      await tx`INSERT INTO schema_migrations (version) VALUES (${version})`;
    });
    done.push(version);
  }
  return done;
}
