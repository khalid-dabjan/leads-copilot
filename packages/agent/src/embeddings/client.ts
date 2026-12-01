import { z } from "zod";
import type { EmbeddingConfig } from "./config.js";

export type EmbeddingInputType = "document" | "query";

export type EmbedResult = { vectors: number[][]; totalTokens: number };

/** The only embedding surface the rest of the code uses. */
export type Embedder = {
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], inputType: EmbeddingInputType, options?: { signal?: AbortSignal }): Promise<EmbedResult>;
};

export class EmbeddingError extends Error {
  override name = "EmbeddingError";
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

const VoyageResponse = z.object({
  data: z.array(z.object({ embedding: z.array(z.number()), index: z.number().int() })),
  model: z.string(),
  usage: z.object({ total_tokens: z.number().int() }),
});


export function createEmbedder(config: EmbeddingConfig, deps: { fetch?: FetchLike } = {}): Embedder {
  return createVoyageEmbedder(config, deps.fetch ?? (globalThis.fetch as unknown as FetchLike));
}

/** Voyage embeddings over plain fetch: POST /v1/embeddings with input_type and output_dimension. */
export function createVoyageEmbedder(config: EmbeddingConfig, fetchImpl: FetchLike): Embedder {
  return {
    model: config.model,
    dimensions: config.dimensions,
    async embed(texts, inputType, options = {}) {
      if (texts.length === 0) return { vectors: [], totalTokens: 0 };
      const res = await fetchImpl(`${config.baseUrl}/embeddings`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({ input: texts, model: config.model, input_type: inputType, output_dimension: config.dimensions }),
        ...(options.signal ? { signal: options.signal } : {}),
      });
      if (!res.ok) {
        const body = (await res.text().catch(() => "")).slice(0, 300);
        throw new EmbeddingError(`Voyage returned ${res.status}: ${body}`, res.status);
      }
      const parsed = VoyageResponse.safeParse(await res.json());
      if (!parsed.success) throw new EmbeddingError(`Unexpected Voyage response: ${parsed.error.message}`);
      const vectors = [...parsed.data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      if (vectors.length !== texts.length) throw new EmbeddingError(`Voyage returned ${vectors.length} embeddings for ${texts.length} inputs`);
      const wrong = vectors.find((v) => v.length !== config.dimensions);
      if (wrong) throw new EmbeddingError(`Voyage returned ${wrong.length} dimensions, expected ${config.dimensions}`);
      return { vectors, totalTokens: parsed.data.usage.total_tokens };
    },
  };
}

/** True for request errors (4xx other than 408 and 429) that a retry cannot fix. */
export function isPermanentEmbeddingError(err: unknown): boolean {
  const status = err instanceof EmbeddingError ? err.status : undefined;
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
}
