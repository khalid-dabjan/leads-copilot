import { describe, expect, it } from "vitest";
import { FSI, PDI, isolateLatinRuns, lineDirection, stripIsolates } from "./bidi.js";

const show = (s: string) => s.replaceAll(FSI, "⁨[").replaceAll(PDI, "]⁩");

describe("isolateLatinRuns", () => {
  it("isolates refs and building names in an Arabic reply, keeping punctuation outside", () => {
    const line = "- DNC-R-JVC-080 في Saffron Place: شقة غرفتين، 1,200 قدم مربع";
    expect(show(isolateLatinRuns(line))).toBe("- ⁨[DNC-R-JVC-080]⁩ في ⁨[Saffron Place]⁩: شقة غرفتين، 1,200 قدم مربع");
  });

  it("handles names with a street number and trailing commas", () => {
    expect(show(isolateLatinRuns("في Solace Terraces, Street 7، تاون هاوس"))).toBe("في ⁨[Solace Terraces, Street 7]⁩، تاون هاوس");
  });

  it("leaves English (mostly Latin) text untouched", () => {
    const en = "DNC-R-ARR-093, Iris Grove: AED 227,000 per year";
    expect(isolateLatinRuns(en)).toBe(en);
  });

  it("is idempotent, and the clean text can be recovered", () => {
    const ar = "عندي خيار في Nova Heights برقم DNC-R-JVC-114.";
    const once = isolateLatinRuns(ar);
    expect(isolateLatinRuns(once)).toBe(once);
    expect(stripIsolates(once)).toBe(ar);
    expect(show(once)).toBe("عندي خيار في ⁨[Nova Heights]⁩ برقم ⁨[DNC-R-JVC-114]⁩.");
  });
});

describe("lineDirection", () => {
  it("skips isolated Latin runs, so an Arabic line that starts with a ref is right to left", () => {
    expect(lineDirection(isolateLatinRuns("- DNC-R-JVC-080 في Saffron Place: شقة غرفتين"), "rtl")).toBe("rtl");
  });
  it("is left to right for English lines and uses the fallback when no letter decides", () => {
    expect(lineDirection("Hi Emily, here are three options:", "rtl")).toBe("ltr");
    expect(lineDirection("1,200 / 2027", "rtl")).toBe("rtl");
    expect(lineDirection("", "ltr")).toBe("ltr");
  });
});
