import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildJudgeUser } from "@lead-copilot/agent";
import { EvalCase } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { judgeInputFor } from "./judge-input.js";

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const cases = readdirSync(root("evals/cases"))
  .filter((f) => f.endsWith(".json"))
  .flatMap((f) => z.array(EvalCase).parse(JSON.parse(readFileSync(root(`evals/cases/${f}`), "utf8"))));

describe("judge input never leaks the expected answer", () => {
  it.each(cases.map((c) => [c.id, c] as const))("%s", (_id, c) => {
    const prompt = buildJudgeUser(judgeInputFor(c, "REPLY UNDER TEST", "Warm."));
    expect(prompt).toContain("REPLY UNDER TEST");
    for (const criterion of c.expect.judgeCriteria ?? []) expect(prompt).toContain(criterion);
    // Nothing from the answer key: description, failsIf, expected action, profile, cited-listing constraints.
    expect(prompt).not.toContain(c.description);
    for (const f of c.failsIf) expect(prompt).not.toContain(f);
    expect(prompt).not.toMatch(/"expect"|failsIf|handoffReason|citedListings|mustInclude|mustExclude|"action"/);
    for (const id of [...(c.expect.citedListings?.mustInclude ?? []), ...(c.expect.citedListings?.mustExclude ?? [])]) expect(prompt).not.toContain(id);
  });
});
