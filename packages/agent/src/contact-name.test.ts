import { describe, expect, it } from "vitest";
import { firstNameFromContact, greetingName } from "./contact-name.js";

describe("firstNameFromContact", () => {
  it.each([
    ["Emily", "Emily"],
    ["Emily Carter", "Emily"],
    ["MARK", "Mark"],
    ["anne-marie Dubois", "Anne-Marie"],
    ["Mr. Ahmed Khan", "Ahmed"],
    ["محمد", "محمد"],
    ["سارة العلي", "سارة"],
    ["Анна", "Анна"],
  ])("%s -> %s", (input, out) => {
    expect(firstNameFromContact(input)).toBe(out);
  });

  it.each([null, "", "   ", "Customer", "Dubai Homes LLC", "Prime Properties", "+971 50 123 4567", "John2", "👑King👑", "J", "Sales Team", "info@x.com", "Lead"])("rejects %s", (input) => {
    expect(firstNameFromContact(input)).toBeNull();
  });
});

describe("greetingName", () => {
  it("a stated name always wins over the contact name", () => {
    expect(greetingName("Sarah Jones", "Mark")).toBe("Sarah");
  });
  it("falls back to a plausible contact first name, else nothing", () => {
    expect(greetingName(null, "Mark Smith")).toBe("Mark");
    expect(greetingName(null, "Prime Properties")).toBeNull();
    expect(greetingName(null, null)).toBeNull();
  });
});
