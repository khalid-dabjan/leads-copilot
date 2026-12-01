import postgres, { type Sql } from "postgres";

export type Db = Sql;

/** A Postgres client. Callers own its lifetime and must call `end()`. */
export function connectDb(url: string, options: { max?: number } = {}): Db {
  return postgres(url, { max: options.max ?? 5, onnotice: () => {} });
}
