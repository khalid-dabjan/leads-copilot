import type { Usage } from "./types.js";

/**
 * USD per million tokens, per model ID.
 *
 * Source: https://platform.claude.com/docs/en/about-claude/pricing (Claude API, global routing)
 * Checked: 2026-12-01
 *
 * Bedrock IDs are absent on purpose: Bedrock sets its own regional prices
 * (https://aws.amazon.com/bedrock/pricing/) and we have not verified them. Unknown
 * models are logged with cost 0 and `priceUnknown: true`. Never guess a price here.
 */
export const PRICES_CHECKED = "2026-12-01";

export type ModelPrice = {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  /** Some models charge more once the prompt (input + cache reads + cache writes) exceeds a threshold. */
  longContext?: { overTokens: number; price: Omit<ModelPrice, "longContext"> };
};

export const PRICES: Record<string, ModelPrice> = {
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheWrite5m: 0.125,
    cacheWrite1h: 0.2,
    cacheRead: 0.01,
    longContext: {
      overTokens: 100_000,
      price: { input: 0.5, output: 2.5, cacheWrite5m: 0.625, cacheWrite1h: 1, cacheRead: 0.05 },
    },
  },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 },
  "claude-sonnet-5": { input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.2 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheWrite5m: 1.25, cacheWrite1h: 2, cacheRead: 0.1 },
  // Embeddings: input tokens only. Source: https://docs.voyageai.com/docs/pricing, checked 2026-12-01.
  // List price; the first 200M tokens per account are free, which is not modelled here.
  "voyage-4": { input: 0.06, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 },
};

export type CostResult = { costUsd: number; priceKnown: boolean };

export function costUsd(model: string, usage: Usage): CostResult {
  const base = PRICES[model];
  if (!base) return { costUsd: 0, priceKnown: false };

  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWriteTotal = usage.cache_creation_input_tokens ?? 0;
  // Without a TTL breakdown, assume the default 5-minute cache.
  const write1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const write5m = usage.cache_creation ? usage.cache_creation.ephemeral_5m_input_tokens : cacheWriteTotal;

  const promptTokens = usage.input_tokens + cacheRead + cacheWriteTotal;
  const p = base.longContext && promptTokens > base.longContext.overTokens ? base.longContext.price : base;

  const micro =
    usage.input_tokens * p.input +
    usage.output_tokens * p.output +
    cacheRead * p.cacheRead +
    write5m * p.cacheWrite5m +
    write1h * p.cacheWrite1h;
  return { costUsd: micro / 1_000_000, priceKnown: true };
}
