import { describe, expect, it } from "vitest";
import { agreement, sample, type Candidate } from "./calibration.js";

const cand = (id: string, kase: string, kind: string, verdict: "pass" | "fail"): Candidate => ({
  item: { id, source: "judge", kind, case: kase, question: "q", conversation: [], reply: "r" },
  model: { verdict, reason: "r" },
});

describe("agreement", () => {
  it("computes agreement and Cohen's kappa from a 2x2 table", () => {
    // 20 items: model/human pass/pass 8, pass/fail 2, fail/pass 1, fail/fail 9.
    const pairs = [
      ...Array.from({ length: 8 }, () => ({ model: "pass" as const, human: "pass" as const })),
      ...Array.from({ length: 2 }, () => ({ model: "pass" as const, human: "fail" as const })),
      ...Array.from({ length: 1 }, () => ({ model: "fail" as const, human: "pass" as const })),
      ...Array.from({ length: 9 }, () => ({ model: "fail" as const, human: "fail" as const })),
    ];
    const a = agreement(pairs);
    expect(a.agree).toBe(17);
    expect(a.matrix).toEqual({ pass: { pass: 8, fail: 2 }, fail: { pass: 1, fail: 9 } });
    // po = 0.85, pe = 0.5*0.45 + 0.5*0.55 = 0.5, kappa = 0.7
    expect(a.kappa).toBeCloseTo(0.7, 10);
  });

  it("reports kappa as undefined when both raters only ever said one thing", () => {
    expect(agreement([{ model: "pass", human: "pass" }]).kappa).toBeNull();
    expect(agreement([]).n).toBe(0);
  });
});

describe("sample", () => {
  const pool = [
    ...Array.from({ length: 30 }, (_, i) => cand(`p${i}`, `case${i % 15}`, ["criterion", "tone", "language"][i % 3]!, "pass")),
    ...Array.from({ length: 6 }, (_, i) => cand(`f${i}`, `case${i}`, i % 2 ? "tone" : "criterion", "fail")),
  ];

  it("is deterministic for a seed", () => {
    expect(sample(pool, 20, 7).map((c) => c.item.id)).toEqual(sample(pool, 20, 7).map((c) => c.item.id));
  });

  it("takes every failure when they are rare, fills with passes, and caps items per case", () => {
    const s = sample(pool, 20, 7);
    expect(s).toHaveLength(20);
    expect(s.filter((c) => c.model.verdict === "fail")).toHaveLength(6);
    const perCase = new Map<string, number>();
    for (const c of s) perCase.set(c.item.case, (perCase.get(c.item.case) ?? 0) + 1);
    expect(Math.max(...perCase.values())).toBeLessThanOrEqual(2);
  });

  it("balances pass and fail when both are plentiful", () => {
    const big = [...pool, ...Array.from({ length: 30 }, (_, i) => cand(`g${i}`, `other${i}`, "criterion", "fail"))];
    const s = sample(big, 20, 3);
    expect(s.filter((c) => c.model.verdict === "fail")).toHaveLength(10);
    expect(new Set(s.map((c) => c.item.kind)).size).toBe(3);
  });
});
