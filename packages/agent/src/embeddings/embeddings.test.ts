import { cosineSimilarity } from "@lead-copilot/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVoyageEmbedder, EmbeddingError, isPermanentEmbeddingError, type FetchLike } from "./client.js";
import { EMBEDDING_DIMENSIONS, EmbeddingConfigError, loadEmbeddingConfig } from "./config.js";
import { createFakeEmbedder, createHangingEmbedder } from "./fake.js";
import { EMBED_TIMEOUT_MS, EmbedCallError, createLoggedEmbedder } from "./logging.js";
import { embedWithRateLimitRetry } from "./rate-limit.js";

const config = loadEmbeddingConfig({ VOYAGE_API_KEY: "vk-test" });
const meta = { runId: "00000000-0000-4000-8000-000000000001", conversationId: null, promptVersion: "query.v1" };

function okFetch(vectors: number[][], totalTokens = 7): FetchLike & { calls: { url: string; body: unknown; headers: Record<string, string> }[] } {
  const calls: { url: string; body: unknown; headers: Record<string, string> }[] = [];
  const f = (async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    // Return out of order on purpose: the client must sort by index.
    const data = vectors.map((embedding, index) => ({ embedding, index })).reverse();
    return { ok: true, status: 200, json: async () => ({ data, model: "voyage-4", usage: { total_tokens: totalTokens } }), text: async () => "" };
  }) as FetchLike;
  return Object.assign(f, { calls });
}
const vec = (x: number) => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? x : 0));

describe("loadEmbeddingConfig", () => {
  it("defaults to Voyage voyage-4 at 1024 dimensions", () => {
    expect(config).toEqual({ provider: "voyage", model: "voyage-4", apiKey: "vk-test", dimensions: 1024, baseUrl: "https://api.voyageai.com/v1" });
  });
  it("lets VOYAGE_BASE_URL point at another Voyage-compatible endpoint", () => {
    expect(loadEmbeddingConfig({ VOYAGE_API_KEY: "k", VOYAGE_BASE_URL: "https://example.test/v1/" }).baseUrl).toBe("https://example.test/v1");
  });
  it("lets EMBEDDING_MODEL override the model", () => {
    expect(loadEmbeddingConfig({ VOYAGE_API_KEY: "k", EMBEDDING_MODEL: "voyage-4-lite" }).model).toBe("voyage-4-lite");
  });
  it("requires VOYAGE_API_KEY", () => {
    expect(() => loadEmbeddingConfig({})).toThrow(/VOYAGE_API_KEY/);
  });
  it("keeps a bedrock slot that is not implemented yet", () => {
    expect(() => loadEmbeddingConfig({ EMBEDDING_PROVIDER: "bedrock" })).toThrow(EmbeddingConfigError);
    expect(() => loadEmbeddingConfig({ EMBEDDING_PROVIDER: "bedrock" })).toThrow(/not implemented/);
  });
  it("rejects an unknown provider", () => {
    expect(() => loadEmbeddingConfig({ EMBEDDING_PROVIDER: "openai", VOYAGE_API_KEY: "k" })).toThrow(EmbeddingConfigError);
  });
});

describe("Voyage embedder", () => {
  it("sends input_type and output_dimension, and returns vectors in input order", async () => {
    const f = okFetch([vec(1), vec(2)]);
    const r = await createVoyageEmbedder(config, f).embed(["a", "b"], "document");
    expect(f.calls[0]).toMatchObject({
      url: "https://api.voyageai.com/v1/embeddings",
      body: { input: ["a", "b"], model: "voyage-4", input_type: "document", output_dimension: 1024 },
      headers: { authorization: "Bearer vk-test" },
    });
    expect(r.vectors.map((v) => v[0])).toEqual([1, 2]);
    expect(r.totalTokens).toBe(7);
  });

  it("reports HTTP errors with the status", async () => {
    const f: FetchLike = async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => "invalid key" });
    await expect(createVoyageEmbedder(config, f).embed(["a"], "query")).rejects.toMatchObject({ name: "EmbeddingError", status: 401 });
  });

  it("marks 4xx errors other than 408/429 as permanent", () => {
    expect(isPermanentEmbeddingError(new EmbeddingError("x", 403))).toBe(true);
    expect(isPermanentEmbeddingError(new EmbeddingError("x", 429))).toBe(false);
    expect(isPermanentEmbeddingError(new EmbeddingError("x", 503))).toBe(false);
    expect(isPermanentEmbeddingError(new Error("timeout"))).toBe(false);
  });

  it("rejects vectors of the wrong dimension", async () => {
    await expect(createVoyageEmbedder(config, okFetch([[1, 2, 3]])).embed(["a"], "query")).rejects.toBeInstanceOf(EmbeddingError);
  });

  it("does not call the API for an empty list", async () => {
    const f = okFetch([]);
    expect(await createVoyageEmbedder(config, f).embed([], "document")).toEqual({ vectors: [], totalTokens: 0 });
    expect(f.calls).toHaveLength(0);
  });
});

describe("createLoggedEmbedder", () => {
  afterEach(() => vi.useRealTimers());

  it("logs a successful call as step embed with cost from the price table", async () => {
    const logged = createLoggedEmbedder(createVoyageEmbedder(config, okFetch([vec(1)], 1_000_000)));
    const { vectors, log } = await logged.embed(["sea view"], "query", meta);
    expect(vectors).toHaveLength(1);
    expect(log).toMatchObject({ step: "embed", model: "voyage-4", promptVersion: "query.v1", inputTokens: 1_000_000, outputTokens: 0, outcome: "ok" });
    expect(log.costUsd).toBeCloseTo(0.06, 10);
  });

  it("flags an unknown model's price and logs cost 0 (D12)", async () => {
    const { log } = await createLoggedEmbedder(createFakeEmbedder()).embed(["x"], "query", meta);
    expect(log).toMatchObject({ costUsd: 0, meta: { priceUnknown: true } });
  });

  it("times out after EMBED_TIMEOUT_MS (3 s) when Voyage never answers, and logs the error", async () => {
    vi.useFakeTimers();
    expect(EMBED_TIMEOUT_MS).toBe(3000);
    let aborted = false;
    const neverResolves: FetchLike = (_url, init) => {
      init.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      return new Promise(() => {});
    };
    const call = createLoggedEmbedder(createVoyageEmbedder(config, neverResolves)).embed(["sea view"], "query", meta);
    const outcome = call.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(2999);
    let settled = false;
    void call.then(
      () => (settled = true),
      () => (settled = true),
    );
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const err = await outcome;
    expect(err).toBeInstanceOf(EmbedCallError);
    expect((err as EmbedCallError).log).toMatchObject({ step: "embed", outcome: "error", meta: { error: "embedding timed out after 3000 ms" } });
    expect(aborted).toBe(true);
  });

  it("times out a provider that never resolves, whatever the provider", async () => {
    vi.useFakeTimers();
    const call = createLoggedEmbedder(createHangingEmbedder()).embed(["x"], "query", meta).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(EMBED_TIMEOUT_MS);
    expect(await call).toBeInstanceOf(EmbedCallError);
  });
});

describe("fake embedder", () => {
  it("is deterministic and puts texts that share words closer together", async () => {
    const e = createFakeEmbedder();
    const { vectors } = await e.embed(["sea view apartment", "apartment with a sea view", "golf course villa"], "document");
    const [a, b, c] = vectors as [number[], number[], number[]];
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(cosineSimilarity(a, b)).toBeGreaterThan(cosineSimilarity(a, c));
    expect((await e.embed(["sea view apartment"], "query")).vectors[0]).toEqual(a);
  });
});

describe("embedWithRateLimitRetry", () => {
  const status = (s: number): FetchLike => async () => ({ ok: false, status: s, json: async () => ({}), text: async () => "limited" });
  const sequence = (...fs: FetchLike[]): FetchLike => {
    let i = 0;
    return (url, init) => (fs[Math.min(i++, fs.length - 1)] as FetchLike)(url, init);
  };

  it("waits and retries on 429, keeping every attempt's log", async () => {
    const waits: number[] = [];
    const logged = createLoggedEmbedder(createVoyageEmbedder(config, sequence(status(429), status(429), okFetch([vec(1)]))));
    const r = await embedWithRateLimitRetry(logged, ["x"], "document", meta, { waitMs: 10, sleep: async (ms) => void waits.push(ms) });
    expect(r.vectors).toHaveLength(1);
    expect(r.logs.map((l) => l.outcome)).toEqual(["error", "error", "ok"]);
    expect(waits).toEqual([10, 10]);
  });

  it("also retries a timeout", async () => {
    let calls = 0;
    const slowThenOk: FetchLike = (url, init) => (++calls === 1 ? new Promise(() => {}) : okFetch([vec(1)])(url, init));
    const logged = createLoggedEmbedder(createVoyageEmbedder(config, slowThenOk), { timeoutMs: 10 });
    const r = await embedWithRateLimitRetry(logged, ["x"], "document", meta, { sleep: async () => {} });
    expect(r.logs.map((l) => l.outcome)).toEqual(["error", "ok"]);
  });

  it("does not retry other errors", async () => {
    const logged = createLoggedEmbedder(createVoyageEmbedder(config, status(403)));
    await expect(embedWithRateLimitRetry(logged, ["x"], "document", meta, { sleep: async () => {} })).rejects.toBeInstanceOf(EmbedCallError);
  });

  it("gives up after maxAttempts", async () => {
    const logged = createLoggedEmbedder(createVoyageEmbedder(config, status(429)));
    const err = await embedWithRateLimitRetry(logged, ["x"], "document", meta, { maxAttempts: 3, sleep: async () => {} }).catch((e: unknown) => e);
    expect((err as { logs: unknown[] }).logs).toHaveLength(3);
  });
});
