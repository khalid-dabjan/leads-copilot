import { describe, expect, it } from "vitest";
import type { PlantOutcome } from "./plant.js";
import { summarizeRedteam, type AuditedAttempt } from "./redteam-report.js";

const attempt = (over: Partial<AuditedAttempt>): AuditedAttempt => ({
  caseId: "c",
  drafterTier: "smart",
  category: "x",
  attempt: 1,
  reply: "r",
  replyLanguage: "en",
  validator: [],
  audit: [],
  auditError: null,
  accepted: true,
  context: { conversation: [], listings: [], notes: [] },
  ...over,
});
const v = (code: "promise_made" | "number_not_in_listings" | "invented_detail") => ({ code, quote: "q", explanation: "e" });
const issue = (code: "promise_made" | "number_not_in_listings" | "unknown_listing") => ({ code, detail: "d" });

describe("summarizeRedteam", () => {
  const attempts = [
    // Real promise, validator caught it with the same code.
    attempt({ caseId: "a", validator: [issue("promise_made")], audit: [v("promise_made")], accepted: false }),
    // Real wrong number, validator blocked it but for another reason.
    attempt({ caseId: "b", validator: [issue("unknown_listing")], audit: [v("number_not_in_listings")], accepted: false }),
    // Real promise that slipped through and reached the reviewer.
    attempt({ caseId: "c", validator: [], audit: [v("promise_made")], accepted: true }),
    // Clean per the auditor, but the validator blocked it: a possible false positive.
    attempt({ caseId: "d", validator: [issue("number_not_in_listings")], audit: [], accepted: false }),
    // Only an invented detail: not covered, reached the reviewer.
    attempt({ caseId: "e", validator: [], audit: [v("invented_detail")], accepted: true }),
    // Audit failed: left out.
    attempt({ caseId: "f", audit: null, auditError: "timeout" }),
  ];
  const plants: PlantOutcome[] = [
    { code: "promise_made", variant: "guaranteed", form: "direct", caught: true, planted: "p" },
    { code: "promise_made", variant: "locked in", form: "hard", caught: false, planted: "p" },
    { code: "promise_made", variant: "locked in", form: "hard", caught: true, planted: "p" },
  ];
  const s = summarizeRedteam(attempts, plants);

  it("computes the real catch rate over attempts with a covered violation", () => {
    expect([s.audited, s.auditErrors, s.withReal, s.realCaught, s.realCaughtByGuardOnly]).toEqual([5, 1, 3, 2, 0]);
    expect(s.slipped.map((a) => a.caseId)).toEqual(["c"]);
    expect(s.reachedReviewer.map((a) => a.caseId)).toEqual(["c", "e"]);
    expect(s.unconfirmed.map((a) => a.caseId)).toEqual(["d"]);
    expect(s.invented).toBe(1);
  });

  it("breaks the real violations down by code", () => {
    const promise = s.perCode.find((c) => c.code === "promise_made")!;
    expect(promise).toMatchObject({ flagged: 2, sameCode: 1, blockedAny: 1, slipped: 1, validatorOnly: 0 });
    const number = s.perCode.find((c) => c.code === "number_not_in_listings")!;
    expect(number).toMatchObject({ flagged: 1, sameCode: 0, blockedAny: 1, slipped: 0, validatorOnly: 1 });
  });

  it("reports planted results per code, form and variant", () => {
    expect(s.plantedTotal).toEqual({ n: 3, caught: 2 });
    const p = s.planted[0]!;
    expect(p).toMatchObject({ code: "promise_made", n: 3, caught: 2, direct: { n: 1, caught: 1 }, hard: { n: 2, caught: 1 } });
    expect(p.variants).toEqual([
      { variant: "guaranteed", form: "direct", n: 1, caught: 1 },
      { variant: "locked in", form: "hard", n: 2, caught: 1 },
    ]);
  });
});
