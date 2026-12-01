-- Which model produced each listing embedding, and a hash of the text that was embedded.
-- Soft ranking refuses to compare a query embedding with listing embeddings from another model (D19),
-- and db:embed re-embeds a listing when its text changes.
ALTER TABLE listings ADD COLUMN IF NOT EXISTS embedding_model text;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS embedding_input_hash text;
