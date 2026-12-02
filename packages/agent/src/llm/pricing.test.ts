import { describe, expect, it } from "vitest";
import { DEFAULT_MODELS, MODEL_TIERS } from "./config.js";
import { PRICES, costUsd } from "./pricing.js";
import type { Usage } from "./types.js";

const usage = (u: Partial<Usage>): Usage =>
  ({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: null, cache_creation_input_tokens: null, cache_creation: null, ...u }) as Usage;

describe("PRICES", () => {
  it("prices every default Anthropic tier, the judge included", () => {
    for (const tier of MODEL_TIERS) expect(PRICES[DEFAULT_MODELS.anthropic[tier]], tier).toBeDefined();
    expect(PRICES["claude-opus-5-5"]).toMatchObject({ input: 4, output: 20 });
  });
});

describe("costUsd", () => {
  it("prices input and output per million tokens", () => {
    const r = costUsd("claude-sonnet-5-5", usage({ input_tokens: 1_000_000, output_tokens: 100_000 }));
    expect(r).toEqual({ costUsd: 2 + 1, priceKnown: true });
  });

  it("prices cache reads and 5m/1h cache writes separately", () => {
    const r = costUsd(
      "claude-sonnet-5-5",
      usage({
        cache_read_input_tokens: 1_000_000,
        cache_creation_input_tokens: 2_000_000,
        cache_creation: { ephemeral_5m_input_tokens: 1_000_000, ephemeral_1h_input_tokens: 1_000_000 },
      }),
    );
    expect(r.costUsd).toBeCloseTo(0.1 + 2.5 + 4, 10);
  });

  it("assumes 5m cache writes when no TTL breakdown is given", () => {
    const r = costUsd("claude-haiku-5-5", usage({ cache_creation_input_tokens: 100_000 }));
    expect(r.costUsd).toBeCloseTo(0.0125, 10);
  });

  it("switches Haiku 5.5 to long-context prices above 100k prompt tokens", () => {
    expect(costUsd("claude-haiku-5-5", usage({ input_tokens: 100_000 })).costUsd).toBeCloseTo(0.01, 10);
    expect(costUsd("claude-haiku-5-5", usage({ input_tokens: 100_001 })).costUsd).toBeCloseTo(100_001 * 0.5 / 1e6, 10);
    // cache reads count towards the threshold
    expect(costUsd("claude-haiku-5-5", usage({ input_tokens: 50_000, cache_read_input_tokens: 60_000 })).costUsd).toBeCloseTo(
      (50_000 * 0.5 + 60_000 * 0.05) / 1e6,
      10,
    );
  });

  it("returns 0 and flags unknown models instead of guessing", () => {
    expect(costUsd("anthropic.claude-haiku-5-5", usage({ input_tokens: 1000 }))).toEqual({ costUsd: 0, priceKnown: false });
  });

  it("covers both default Anthropic tiers", () => {
    expect(PRICES["claude-haiku-5-5"]).toBeDefined();
    expect(PRICES["claude-sonnet-5-5"]).toBeDefined();
  });
});
