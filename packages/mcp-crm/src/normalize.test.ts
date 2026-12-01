import { describe, expect, it } from "vitest";
import { seedRecords } from "../test/seed.js";
import { isUsableName, mergeRecords, nextStatus, normalizePhone, normalizeRecord, parseArea, parseBedrooms, parseBudget, parseCrmDate, parseStatus, STATUS_MAP } from "./normalize.js";

describe("normalizePhone", () => {
  it.each([
    ["055 462 0595", "+971554620595"],
    ["+971-55-4620595", "+971554620595"],
    ["00971503079313", "+971503079313"],
    ["971 50 3079313", "+971503079313"],
    ["0505762221", "+971505762221"],
    ["+44 7957115798", "+447957115798"],
    ["00491551950641", "+491551950641"],
    ["+91 9548903540", "+919548903540"],
  ])("%s -> %s", (raw, e164) => {
    expect(normalizePhone(raw)).toEqual({ value: e164, problem: null });
  });

  it("rejects junk and treats empty as missing", () => {
    expect(normalizePhone("123")).toEqual({ value: null, problem: "not a phone number" });
    expect(normalizePhone("")).toEqual({ value: null, problem: null });
  });

  it("keeps a possible-but-invalid number, with the problem noted", () => {
    expect(normalizePhone("+44 7633198984")).toEqual({ value: "+447633198984", problem: "possible but not a valid number for its country" });
  });

  it("tells apart numbers from different countries that share their last 9 digits", () => {
    const uae = normalizePhone("050 123 4567").value;
    const uk = normalizePhone("+44 7501 234567").value;
    expect(uae?.slice(-9)).toBe(uk?.slice(-9));
    expect(uae).toBe("+971501234567");
    expect(uk).toBe("+447501234567");
  });
});

describe("value parsers", () => {
  it.each([
    ["2026-02-05T08:00:00.000Z", "2026-02-05"],
    ["03/02/2025", "2025-02-03"],
    ["June 24, 2025", "2025-06-24"],
  ])("date %s -> %s", (raw, iso) => expect(parseCrmDate(raw).value).toBe(iso));

  it("rejects impossible dates and unknown formats", () => {
    expect(parseCrmDate("31/02/2025").problem).toBe("not a calendar date");
    expect(parseCrmDate("next week").problem).toBe("unknown date format");
  });

  it.each([
    ["AED 65,000", 65_000],
    ["115k", 115_000],
    ["135K/yr", 135_000],
    ["2.00 mil", 2_000_000],
    ["AED 1.1M", 1_100_000],
    ["4,050,000", 4_050_000],
    ["4150000.0000000005", 4_150_000],
    ["850.0000000000001k", 850_000],
  ])("budget %s -> %d", (raw, n) => expect(parseBudget(raw).value).toBe(n));

  it.each([
    ["1BR", 1],
    ["1 bed", 1],
    ["Studio", 0],
    ["0BR", 0],
    ["3", 3],
  ])("bedrooms %s -> %d", (raw, n) => expect(parseBedrooms(raw).value).toBe(n));

  it("maps area nicknames to canonical communities and flags unknown ones", () => {
    expect(parseArea("DHE").value).toEqual(["Dubai Hills Estate"]);
    expect(parseArea("bus. bay").value).toEqual(["Business Bay"]);
    expect(parseArea("marina, JLT").value).toEqual(["Dubai Marina", "Jumeirah Lake Towers"]);
    expect(parseArea("Mirdif", ["Mirdif"]).value).toEqual(["Mirdif"]);
    expect(parseArea("Atlantis")).toEqual({ value: ["Atlantis"], problem: 'unknown area "Atlantis"' });
  });

  it("maps every free-text status in the seed", () => {
    expect(parseStatus("LOST - WENT WITH OTHER AGENT").value).toBe("lost");
    expect(parseStatus(null).value).toBe("new");
    expect(parseStatus("f/up").value).toBe("contacted");
    expect(parseStatus("maybe later").problem).toBe("unknown status");
    expect(Object.keys(STATUS_MAP).length).toBeGreaterThan(10);
  });
});

describe("isUsableName", () => {
  it("rejects empty and placeholder names, accepts real ones in any script", () => {
    for (const n of ["", "  ", "test test", "Test", "n/a", "unknown", "asdf", null]) expect(isUsableName(n)).toBe(false);
    for (const n of ["Hassan", "Lina Menon", "عمر خليل", "Test Kitchen LLC"]) expect(isUsableName(n)).toBe(true);
  });
});

describe("nextStatus (forward only)", () => {
  it("never moves a lead backwards", () => {
    expect(nextStatus("viewing_booked", "contacted")).toBe("viewing_booked");
    expect(nextStatus("contacted", "qualified")).toBe("qualified");
    expect(nextStatus(null, "contacted")).toBe("contacted");
  });
  it("sets lost only when asked, and reopens a lost lead that comes back", () => {
    expect(nextStatus("qualified", "lost")).toBe("lost");
    expect(nextStatus("lost", "contacted")).toBe("contacted");
  });
});

describe("the 60 seed records", () => {
  const records = seedRecords.map((r) => normalizeRecord(r));
  const contacts = mergeRecords(records);

  it("all normalize, into 50 contacts (48 valid) with 10 duplicate groups", () => {
    expect(records).toHaveLength(60);
    expect(contacts).toHaveLength(50);
    expect(contacts.filter((c) => c.valid)).toHaveLength(48);
    expect(contacts.filter((c) => c.duplicateIds.length > 0)).toHaveLength(10);
  });

  it("marks the junk records invalid, with the reason", () => {
    const junk = contacts.filter((c) => !c.valid);
    expect(junk.map((c) => c.externalId).sort()).toEqual(["3026", "C-1013"]);
    expect(junk.find((c) => c.externalId === "C-1013")?.invalidReason).toBe('no valid phone ("123") and no usable name ("test test")');
  });

  it("merges Hassan's two records, newest first, keeping the other name", () => {
    const hassan = contacts.find((c) => c.phoneE164 === "+971554620595");
    expect(hassan).toMatchObject({ externalId: "c_71051c66", duplicateIds: ["3019"], fullName: "Hassan Morgan", alternateNames: ["Hassan"], communities: ["Dubai Marina"], budgetAed: 65_000, bedrooms: 1 });
    expect(hassan?.raw).toHaveLength(2);
  });

  it("keeps a name written in another script as an alternate name", () => {
    expect(contacts.find((c) => c.phoneE164 === "+971552781667")).toMatchObject({ fullName: "Omar Khalil", alternateNames: ["عمر خليل"] });
  });

  it("has no alternate names when duplicates agree", () => {
    expect(contacts.find((c) => c.phoneE164 === "+971506205050")?.alternateNames).toEqual([]);
  });

  it("reports exactly the values that failed to parse", () => {
    expect(records.flatMap((r) => r.parseIssues).map((i) => `${i.recordId}:${i.field}:${i.value}`)).toEqual([
      "C-1013:phone:123",
      "c_059b2d3f:phone:+44 7633198984",
    ]);
  });
});
