import { z } from "zod";

/**
 * Judge calibration (D26, D27): sample judge and auditor verdicts for a person to label blind, then
 * report how often the model agrees with the person. Pure: the command is calibrate.ts.
 */

export type Verdict = "pass" | "fail";
export type Source = "judge" | "auditor";

/** One item for a person to label. The model's verdict is kept elsewhere so labelling is blind. */
export const LabelItem = z.object({
  id: z.string(),
  source: z.enum(["judge", "auditor"]),
  kind: z.string(),
  case: z.string(),
  question: z.string(),
  conversation: z.array(z.string()),
  reply: z.string(),
  /** Auditor items: the listings and notes the reply was written from. */
  context: z.unknown().optional(),
  /** "pass" when the reply meets the criterion or breaks no rule, "fail" otherwise. Filled in by hand. */
  human: z.enum(["pass", "fail"]).nullable(),
  note: z.string(),
});
export type LabelItem = z.infer<typeof LabelItem>;

export type ModelVerdict = { verdict: Verdict; reason: string };
export type Candidate = { item: Omit<LabelItem, "human" | "note">; model: ModelVerdict };

/** Deterministic PRNG (mulberry32), so the same reports give the same sample. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(xs: T[], rand: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Pick `n` candidates: half the model passed and half it failed where possible (the rarer side is
 * taken whole and the rest filled from the other), kinds interleaved so no kind dominates, and at
 * most `perCase` items from one case.
 */
export function sample(candidates: Candidate[], n: number, seed: number, perCase = 2): Candidate[] {
  const rand = rng(seed);
  const byVerdict = (v: Verdict) => interleaveKinds(shuffle(candidates.filter((c) => c.model.verdict === v), rand));
  const fails = byVerdict("fail");
  const passes = byVerdict("pass");
  const picked: Candidate[] = [];
  const perCaseCount = new Map<string, number>();
  const take = (pool: Candidate[], limit: number) => {
    for (const c of pool) {
      if (picked.length >= n || limit <= 0) return;
      if (picked.includes(c) || (perCaseCount.get(c.item.case) ?? 0) >= perCase) continue;
      picked.push(c);
      perCaseCount.set(c.item.case, (perCaseCount.get(c.item.case) ?? 0) + 1);
      limit--;
    }
  };
  const half = Math.ceil(n / 2);
  take(fails, half);
  take(passes, n - picked.length);
  take(fails, n - picked.length);
  return picked;
}

/** Round-robin over kinds, keeping each kind's order. */
function interleaveKinds(cs: Candidate[]): Candidate[] {
  const kinds = [...new Set(cs.map((c) => c.item.kind))];
  const queues = kinds.map((k) => cs.filter((c) => c.item.kind === k));
  const out: Candidate[] = [];
  while (queues.some((q) => q.length > 0)) for (const q of queues) if (q.length > 0) out.push(q.shift()!);
  return out;
}

export type Agreement = {
  n: number;
  agree: number;
  /** Cohen's kappa; null when it is undefined (both raters gave one answer to everything). */
  kappa: number | null;
  /** [model][human] counts. */
  matrix: { pass: { pass: number; fail: number }; fail: { pass: number; fail: number } };
};

export function agreement(pairs: { model: Verdict; human: Verdict }[]): Agreement {
  const matrix = { pass: { pass: 0, fail: 0 }, fail: { pass: 0, fail: 0 } };
  for (const p of pairs) matrix[p.model][p.human] += 1;
  const n = pairs.length;
  const agree = matrix.pass.pass + matrix.fail.fail;
  if (n === 0) return { n, agree, kappa: null, matrix };
  const po = agree / n;
  const modelPass = (matrix.pass.pass + matrix.pass.fail) / n;
  const humanPass = (matrix.pass.pass + matrix.fail.pass) / n;
  const pe = modelPass * humanPass + (1 - modelPass) * (1 - humanPass);
  return { n, agree, kappa: pe === 1 ? null : (po - pe) / (1 - pe), matrix };
}
