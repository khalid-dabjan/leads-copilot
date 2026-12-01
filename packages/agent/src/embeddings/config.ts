import { LISTING_EMBEDDING_DIMENSIONS } from "@lead-copilot/shared";
import { z } from "zod";

/**
 * Embedding provider configuration, mirroring src/llm/config.ts. The listings.embedding column is
 * vector(1024), so every provider must produce EMBEDDING_DIMENSIONS-long vectors.
 */
export const EmbeddingProviderName = z.enum(["voyage", "bedrock"]);
export type EmbeddingProviderName = z.infer<typeof EmbeddingProviderName>;

export const EMBEDDING_DIMENSIONS = LISTING_EMBEDDING_DIMENSIONS;
export const DEFAULT_EMBEDDING_MODELS: Record<EmbeddingProviderName, string> = { voyage: "voyage-4", bedrock: "" };

export type EmbeddingConfig = { provider: "voyage"; model: string; apiKey: string; dimensions: number; baseUrl: string };

export const DEFAULT_VOYAGE_BASE_URL = "https://api.voyageai.com/v1";

export class EmbeddingConfigError extends Error {
  override name = "EmbeddingConfigError";
}

const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v.trim() : undefined));

const Env = z.object({
  EMBEDDING_PROVIDER: optional.pipe(EmbeddingProviderName.optional()),
  EMBEDDING_MODEL: optional,
  VOYAGE_API_KEY: optional,
  VOYAGE_BASE_URL: optional,
});

/** Build the embedding config from environment variables (D19). */
export function loadEmbeddingConfig(env: Record<string, string | undefined> = process.env): EmbeddingConfig {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new EmbeddingConfigError(`Invalid embedding environment: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  }
  const e = parsed.data;
  const provider = e.EMBEDDING_PROVIDER ?? "voyage";
  if (provider === "bedrock") {
    throw new EmbeddingConfigError("EMBEDDING_PROVIDER=bedrock is not implemented yet (see D19); use voyage");
  }
  if (!e.VOYAGE_API_KEY) throw new EmbeddingConfigError("EMBEDDING_PROVIDER=voyage needs VOYAGE_API_KEY in .env");
  return {
    provider,
    model: e.EMBEDDING_MODEL ?? DEFAULT_EMBEDDING_MODELS.voyage,
    apiKey: e.VOYAGE_API_KEY,
    dimensions: EMBEDDING_DIMENSIONS,
    baseUrl: (e.VOYAGE_BASE_URL ?? DEFAULT_VOYAGE_BASE_URL).replace(/\/+$/, ""),
  };
}
