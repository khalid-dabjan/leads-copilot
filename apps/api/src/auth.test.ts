import { describe, expect, it } from "vitest";
import { anyPasscodeMatches } from "./auth.js";

describe("anyPasscodeMatches", () => {
  it("accepts either configured passcode and nothing else", () => {
    expect(anyPasscodeMatches(["first-pass", "second-pass"], "first-pass")).toBe(true);
    expect(anyPasscodeMatches(["first-pass", "second-pass"], "second-pass")).toBe(true);
    expect(anyPasscodeMatches(["first-pass", "second-pass"], "wrong")).toBe(false);
    expect(anyPasscodeMatches(["first-pass", "second-pass"], 42)).toBe(false);
  });

  it("ignores an unset second passcode", () => {
    expect(anyPasscodeMatches(["first-pass", undefined], "first-pass")).toBe(true);
    expect(anyPasscodeMatches(["first-pass", undefined], "")).toBe(false);
  });
});
