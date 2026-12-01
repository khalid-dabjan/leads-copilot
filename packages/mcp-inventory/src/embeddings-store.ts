import type { Db } from "./db.js";
import { toVectorLiteral } from "./repo.js";

export type StoredEmbedding = { id: string; model: string; inputHash: string; vector: number[] };

/** Ids of listings whose embedding is missing, from another model, or for text that has changed since. */
export async function staleEmbeddings(sql: Db, model: string, hashes: ReadonlyMap<string, string>): Promise<string[]> {
  const rows = await sql<{ id: string; model: string | null; hash: string | null; has: boolean }[]>`
    SELECT id, embedding_model AS model, embedding_input_hash AS hash, embedding IS NOT NULL AS has FROM listings`;
  return rows.filter((r) => !r.has || r.model !== model || r.hash !== hashes.get(r.id)).map((r) => r.id);
}

export async function storeEmbeddings(sql: Db, rows: StoredEmbedding[]): Promise<void> {
  await sql.begin(async (tx) => {
    for (const r of rows) {
      await tx`
        UPDATE listings SET embedding = ${toVectorLiteral(r.vector)}::vector, embedding_model = ${r.model}, embedding_input_hash = ${r.inputHash}
        WHERE id = ${r.id}`;
    }
  });
}
