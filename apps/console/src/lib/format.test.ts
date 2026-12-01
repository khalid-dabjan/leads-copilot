import { describe, expect, it } from "vitest";
import { MOCK_CONVERSATIONS } from "../mock/fixture.js";
import { editRatio, wordDiff } from "../mock/diff.js";
import { orderConversations } from "./attention.js";
import { aedShort, isArabic, phone, relative, shortDate, usd } from "./format.js";

describe("format", () => {
  it("groups phone numbers after the country code", () => {
    expect(phone("+971501110001")).toBe("+971 50 111 0001");
    expect(phone("+79161110007")).toBe("+7 916 111 0007");
    expect(phone("+447501234567")).toBe("+44 7501 234567");
    expect(phone("+919811110015")).toBe("+91 981 111 0015");
  });

  it("formats money, dates and relative times", () => {
    expect(aedShort(240_000)).toBe("AED 240k");
    expect(aedShort(1_195_000)).toBe("AED 1.2M");
    expect(usd(0.0087)).toBe("$0.0087");
    expect(usd(0.071)).toBe("$0.071");
    expect(shortDate("2027-02-28")).toBe("28 Feb 2027");
    const now = Date.parse("2026-12-01T06:30:00Z");
    expect(relative("2026-12-01T06:28:00Z", now)).toBe("2m");
    expect(relative("2026-12-01T04:30:00Z", now)).toBe("2h");
  });

  it("detects Arabic text", () => {
    expect(isArabic("السلام عليكم، DNC-R-JVC-080")).toBe(true);
    expect(isArabic("Hi, 3ayez studio")).toBe(false);
  });
});

describe("mock word diff", () => {
  it("marks inserted and deleted words, and the share changed", () => {
    const d = wordDiff("can share more details for each", "can share past rents for each");
    expect(d.filter((p) => p.op === "delete").map((p) => p.text.trim())).toEqual(["more details"]);
    expect(d.filter((p) => p.op === "insert").map((p) => p.text.trim())).toEqual(["past rents"]);
    expect(editRatio(d)).toBeGreaterThan(0);
    expect(editRatio(wordDiff("same", "same"))).toBe(0);
  });
});

describe("mock fixture", () => {
  it("parses against the shared console schemas and orders by attention", () => {
    const order = orderConversations(MOCK_CONVERSATIONS).map((c) => c.attention);
    expect(order).toEqual([...order].sort((a, b) => ["needs_review", "handoff", "waiting", "closed"].indexOf(a) - ["needs_review", "handoff", "waiting", "closed"].indexOf(b)));
    expect(MOCK_CONVERSATIONS).toHaveLength(7);
  });
});

describe("E164", () => {
  it("accepts numbers with a country code only", async () => {
    const { E164 } = await import("./attention.js");
    expect(E164.test("+971501110001")).toBe(true);
    expect(E164.test("0501110001")).toBe(false);
    expect(E164.test("+0501110001")).toBe(false);
  });
});
