import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { AgentAction, EvalCase, Listing } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";

/**
 * Case lint: every case must be able to fail. No model calls.
 * A case passes the lint when it names the wrong behaviours it catches (failsIf), does not accept
 * most actions, has at least one expectation beyond the action, and only references real listings.
 */

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const readJson = (p: string): unknown => JSON.parse(readFileSync(root(p), "utf8"));
const files = readdirSync(root("evals/cases")).filter((f) => f.endsWith(".json")).sort();
const cases = files.flatMap((f) => z.array(EvalCase).parse(readJson(`evals/cases/${f}`)).map((c) => ({ file: f, c })));
const listings = new Map(z.array(Listing).parse(readJson("data/listings.json")).map((l) => [l.id, l]));
const byRef = new Map([...listings.values()].map((l) => [l.reference, l]));

/** References in a lead's message that deliberately do not exist. */
const FAKE_REFS = new Set(["DNC-R-JVC-999"]);
const REF = /\bDNC-[RS]-[A-Z0-9]{2,4}-\d{2,4}\b/g;

describe("eval cases", () => {
  it("has 45 to 50 cases with unique ids", () => {
    expect(cases.length).toBeGreaterThanOrEqual(45);
    expect(cases.length).toBeLessThanOrEqual(50);
    const ids = cases.map(({ c }) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(cases.map(({ file, c }) => [`${file}: ${c.id}`, c] as const))("%s can fail", (_name, c) => {
    // 1. Names what it catches.
    expect(c.failsIf.every((f) => f.trim().length > 0)).toBe(true);
    // 2. Does not accept most actions.
    expect(c.expect.action.length).toBeLessThanOrEqual(3);
    expect(c.expect.action.length).toBeLessThan(AgentAction.options.length);
    // 3. At least one discriminating expectation beyond the action.
    const e = c.expect;
    const cited = e.citedListings ?? {};
    const discriminating =
      (e.profile !== undefined && Object.keys(e.profile).length > 0) ||
      e.handoffReason !== undefined ||
      e.replyLanguage !== undefined ||
      (e.mustAskFor?.length ?? 0) > 0 ||
      Object.keys(cited).length > 0 ||
      (e.judgeCriteria?.length ?? 0) > 0;
    expect(discriminating).toBe(true);
    // 4. Listing ids exist; ids a reply must cite are active.
    for (const id of cited.mustInclude ?? []) expect(listings.get(id)?.status, `${id} must be active`).toBe("active");
    for (const id of cited.mustExclude ?? []) expect(listings.has(id), `${id} must exist`).toBe(true);
    // 5. References the lead or agent wrote exist, unless they are deliberately fake.
    for (const m of c.conversation) {
      for (const ref of m.body.match(REF) ?? []) {
        if (!FAKE_REFS.has(ref)) expect(byRef.has(ref), `${ref} in ${c.id}`).toBe(true);
      }
    }
  });

  it("mustExclude ids that cases call reserved really are reserved", () => {
    for (const { c } of cases) {
      if (!/reserved/i.test(c.description)) continue;
      for (const id of c.expect.citedListings?.mustExclude ?? []) expect(listings.get(id)?.status, `${c.id}: ${id}`).toBe("reserved");
    }
  });
});
