import postgres, { type ISql, type Sql } from "postgres";

export type Db = Sql;
export type Q = ISql;

/** A Postgres client for the API. Callers own its lifetime. */
export function connectDb(url: string, options: { max?: number } = {}): Db {
  return postgres(url, { max: options.max ?? 10, onnotice: () => {} });
}

export const iso = (d: Date | string | null): string | null => (d === null ? null : new Date(d).toISOString());
