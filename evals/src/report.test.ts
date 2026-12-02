import { describe, expect, it } from "vitest";
import { mapLimit } from "./pool.js";
import { consistency, percentile } from "./report.js";

describe("percentile (nearest rank)", () => {
  it("handles small samples", () => {
    expect(percentile([], 95)).toBe(0);
    expect(percentile([5], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2);
    expect(percentile([10, 1, 7, 3, 5, 9, 2, 8, 4, 6], 95)).toBe(10);
    expect(percentile(Array.from({ length: 20 }, (_, i) => i + 1), 95)).toBe(19);
  });
});

describe("mapLimit", () => {
  it("keeps order and never exceeds the limit", async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await mapLimit([5, 1, 4, 2, 3, 0], 2, async (n) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, n));
      inFlight--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30, 0]);
    expect(peak).toBe(2);
  });
});

describe("consistency", () => {
  const run = (passed: boolean) => ({ passed, failed: [], action: null });
  it("labels failures by how many runs failed", () => {
    expect(consistency({ passed: true, reruns: [] })).toBeNull();
    expect(consistency({ passed: false, reruns: [] })).toEqual({ failed: 1, runs: 1, label: "not rerun" });
    expect(consistency({ passed: false, reruns: [run(false), run(false)] })).toEqual({ failed: 3, runs: 3, label: "consistent" });
    expect(consistency({ passed: false, reruns: [run(true), run(false)] })).toEqual({ failed: 2, runs: 3, label: "intermittent" });
    expect(consistency({ passed: false, reruns: [run(true), run(true)] })).toEqual({ failed: 1, runs: 3, label: "intermittent" });
  });
});
