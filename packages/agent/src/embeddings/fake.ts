import { EMBEDDING_DIMENSIONS } from "./config.js";
import type { Embedder } from "./client.js";

/**
 * Deterministic embedder for tests: a hashed bag of words, L2-normalised. Texts that share words
 * are close, so "sea view" really is nearer to listings that mention a sea view. No network.
 */
export function createFakeEmbedder(options: { model?: string; dimensions?: number } = {}): Embedder {
  const dimensions = options.dimensions ?? EMBEDDING_DIMENSIONS;
  return {
    model: options.model ?? "fake-bow-1",
    dimensions,
    async embed(texts) {
      return { vectors: texts.map((t) => bagOfWords(t, dimensions)), totalTokens: texts.reduce((n, t) => n + words(t).length, 0) };
    },
  };
}

/** An embedder whose calls never settle, for timeout tests. */
export function createHangingEmbedder(model = "hanging-1"): Embedder {
  return { model, dimensions: EMBEDDING_DIMENSIONS, embed: () => new Promise(() => {}) };
}

const words = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function bagOfWords(text: string, dims: number): number[] {
  const v = new Array<number>(dims).fill(0);
  for (const w of words(text)) {
    const h = fnv1a(w);
    v[h % dims] = (v[h % dims] ?? 0) + 1;
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return norm === 0 ? v : v.map((x) => x / norm);
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
