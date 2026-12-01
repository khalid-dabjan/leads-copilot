import { describe, expect, it } from "vitest";
import { extractFactMentions, normalizeDigits } from "./numbers.js";

const facts = (text: string) => extractFactMentions(text).map(({ kind, value, tolerance }) => ({ kind, value, tolerance }));

describe("normalizeDigits", () => {
  it("maps Arabic-Indic and Persian digits and Arabic separators to ASCII", () => {
    expect(normalizeDigits("١٢٣٠٠٠")).toBe("123000");
    expect(normalizeDigits("۱۲۳")).toBe("123");
    expect(normalizeDigits("١٢٣٬٠٠٠")).toBe("123,000");
    expect(normalizeDigits("١٫٢")).toBe("1.2");
  });
});

describe("extractFactMentions: prices", () => {
  it.each([
    ["AED 123,000 per year", 123_000, 0],
    ["123,000 AED", 123_000, 0],
    ["for 123k a year", 123_000, 500],
    ["123K", 123_000, 500],
    ["AED 1.2M", 1_200_000, 50_000],
    ["1.25M", 1_250_000, 5_000],
    ["1.2 million dirhams", 1_200_000, 50_000],
    ["1.2 mn", 1_200_000, 50_000],
    ["1.2 lakh", 120_000, 5_000],
    ["١٢٣٠٠٠ درهم", 123_000, 0],
    ["١٢٥ ألف درهم", 125_000, 500],
    ["125 الف", 125_000, 500],
    ["١٫٢ مليون درهم", 1_200_000, 50_000],
    ["Dhs 95,000", 95_000, 0],
    ["the rent is 113000 yearly", 113_000, 0],
  ])("%s", (text, value, tolerance) => {
    expect(facts(text)).toEqual([{ kind: "price", value, tolerance }]);
  });

  it("treats a bare number under 10,000 with no unit as not a fact", () => {
    expect(facts("we have 3 options")).toEqual([]);
  });
});

describe("extractFactMentions: sizes and bedrooms", () => {
  it.each([
    ["745 sqft", "size", 745],
    ["1,215 sq ft", "size", 1215],
    ["1,215 square feet", "size", 1215],
    ["٧٤٥ قدم مربع", "size", 745],
    ["3 bed townhouse", "bedrooms", 3],
    ["a 3-bedroom villa", "bedrooms", 3],
    ["3BR", "bedrooms", 3],
    ["2 BHK", "bedrooms", 2],
    ["two-bedroom apartment", "bedrooms", 2],
    ["a studio in JVC", "bedrooms", 0],
    ["شقة غرفتين وصالة", "bedrooms", 2],
    ["٣ غرف نوم", "bedrooms", 3],
    ["استوديو في قرية جميرا", "bedrooms", 0],
  ] as const)("%s", (text, kind, value) => {
    expect(facts(text)).toEqual([{ kind, value, tolerance: 0 }]);
  });
});

describe("extractFactMentions: numbers that are not listing facts", () => {
  it.each([
    ["available from 1 January 2027"],
    ["available from 2027-01-21"],
    ["handover 2027-Q4"],
    ["expected handover in Q3 2027"],
    ["on 21/01 or 22/01/2027"],
    ["viewing at 6pm or 10:30 am"],
    ["الساعة ٦ مساء"],
    ["call me on +971 50 111 0001"],
    ["or 050-111-0001"],
    ["paid in 4 cheques"],
    ["DNC-R-JVC-080 is a nice unit"],
    ["Aurum Gardens, Street 13"],
    ["Hi Emily, thanks for your message"],
  ])("%s", (text) => {
    expect(facts(text)).toEqual([]);
  });
});

describe("extractFactMentions: mixed text", () => {
  it("finds every fact in a full reply", () => {
    const text =
      "DNC-R-JVC-114 is an unfurnished 2-bedroom apartment in JVC, 1,080 sqft, at AED 113,000 per year in 4 cheques, available from 1 January 2027. Call 050 111 0001.";
    expect(facts(text)).toEqual([
      { kind: "bedrooms", value: 2, tolerance: 0 },
      { kind: "size", value: 1080, tolerance: 0 },
      { kind: "price", value: 113_000, tolerance: 0 },
    ]);
  });
});
