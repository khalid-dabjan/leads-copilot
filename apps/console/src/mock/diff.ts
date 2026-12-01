import type { DiffPart } from "@lead-copilot/shared";

/** Word-level LCS diff, for the mock only (the API computes diffs with jsdiff). */
export function wordDiff(before: string, after: string): DiffPart[] {
  // Words keep their trailing whitespace, so a change of several words stays one run.
  const tokens = (t: string) => t.match(/\s*\S+\s*/g) ?? [];
  const a = tokens(before);
  const b = tokens(after);
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const out: DiffPart[] = [];
  const push = (op: DiffPart["op"], text: string) => {
    const last = out.at(-1);
    if (last && last.op === op) last.text += text;
    else out.push({ op, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("equal", a[i]!);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) push("delete", a[i++]!);
    else push("insert", b[j++]!);
  }
  while (i < a.length) push("delete", a[i++]!);
  while (j < b.length) push("insert", b[j++]!);
  return out;
}

/** Share of characters changed, as the API will store it. */
export function editRatio(parts: DiffPart[]): number {
  const changed = parts.filter((p) => p.op !== "equal").reduce((n, p) => n + p.text.length, 0);
  const total = parts.reduce((n, p) => n + p.text.length, 0);
  return total === 0 ? 0 : Math.min(1, changed / total);
}
