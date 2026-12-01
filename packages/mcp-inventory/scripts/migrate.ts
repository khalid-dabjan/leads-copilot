/** pnpm db:migrate — apply db/schema.sql (if the database is empty) and db/migrations/*.sql. */
import { connectDb } from "../src/db.js";
import { migrate } from "../src/migrate.js";
import { databaseUrl, root } from "./env.js";

const sql = connectDb(databaseUrl(), { max: 1 });
try {
  const done = await migrate(sql, root("db"));
  console.log(done.length ? `Applied: ${done.join(", ")}` : "Database is up to date.");
} finally {
  await sql.end();
}
