import { LeadProfile, type DraftResult, type ListingCard } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { validateDraft, type ValidateInput } from "./index.js";
import { detectHandoffTrigger } from "./triggers.js";

const card = (over: Partial<ListingCard> & Pick<ListingCard, "id" | "reference" | "building">): ListingCard => ({
  purpose: "rent",
  propertyType: "apartment",
  community: "Jumeirah Village Circle",
  bedrooms: 2,
  sizeSqft: 1080,
  priceAed: 113_000,
  cheques: 4,
  furnished: false,
  completionStatus: "ready",
  handoverQuarter: null,
  availableFrom: "2027-01-01",
  view: null,
  nearMetro: false,
  petsAllowed: false,
  ...over,
});

const jvc114 = card({ id: "lst_0184", reference: "DNC-R-JVC-114", building: "Saffron One" });
const arr = card({
  id: "lst_0050",
  reference: "DNC-R-ARR-012",
  building: "Solace Terraces, Street 7",
  community: "Arabian Ranches",
  propertyType: "townhouse",
  bedrooms: 3,
  sizeSqft: 2450,
  priceAed: 235_000,
});
const offplan = card({
  id: "lst_0200",
  reference: "DNC-S-DCH-009",
  building: "Opal Court",
  purpose: "sale",
  community: "Dubai Creek Harbour",
  bedrooms: 1,
  sizeSqft: 745,
  priceAed: 1_195_000,
  cheques: null,
  completionStatus: "off_plan",
  handoverQuarter: "2027-Q4",
  availableFrom: null,
});

const KNOWN_BUILDINGS = ["Saffron One", "Saffron Place", "Solace Terraces, Street 7", "Solace Terraces, Street 17", "Opal Court", "Coral Court"];

const draft = (reply: string, over: Partial<DraftResult> = {}): DraftResult => ({
  reply,
  replyLanguage: "en",
  citedListingIds: [],
  proposedViewingSlots: [],
  ...over,
});

function input(over: Partial<ValidateInput> & Pick<ValidateInput, "draft">): ValidateInput {
  return {
    action: "recommend",
    profile: LeadProfile.parse({}),
    listingsThisTurn: [jvc114, arr, offplan],
    knownBuildings: KNOWN_BUILDINGS,
    leadMessages: ["Hi, looking for something"],
    ...over,
  };
}

const codes = (i: ValidateInput) => validateDraft(i).map((x) => x.code);

describe("validateDraft: clean drafts pass", () => {
  it("a recommendation that only uses cited facts", () => {
    const reply =
      "Hi Sophie, DNC-R-JVC-114 in Saffron One is an unfurnished 2-bedroom apartment, 1,080 sqft, at AED 113,000 per year in 4 cheques, available from 1 January 2027. Would you like to view it?";
    expect(validateDraft(input({ draft: draft(reply, { citedListingIds: ["lst_0184"] }) }))).toEqual([]);
  });

  it("an ask with no numbers and no listings", () => {
    expect(codes(input({ action: "ask", draft: draft("Hi! How many bedrooms do you need, and what is your budget?") }))).toEqual([]);
  });

  it("an off-plan sale with rounded price and handover quarter", () => {
    const reply = "DNC-S-DCH-009 in Opal Court is a 1-bedroom off-plan apartment at about AED 1.2M, handover expected 2027-Q4.";
    expect(codes(input({ draft: draft(reply, { citedListingIds: ["lst_0200"] }) }))).toEqual([]);
  });
});

describe("validateDraft: empty_reply", () => {
  it("flags a whitespace-only reply", () => {
    expect(codes(input({ action: "ask", draft: draft("   ") }))).toEqual(["empty_reply"]);
  });
});

describe("validateDraft: unknown_listing", () => {
  it("flags a cited id that the tool did not return this turn", () => {
    expect(codes(input({ draft: draft("Here is one option for you.", { citedListingIds: ["lst_9999"] }) }))).toEqual(["unknown_listing"]);
  });

  it("flags a listing reference in the text that is not cited", () => {
    const reply = "Have a look at DNC-R-JVC-114 and DNC-R-ARR-012.";
    expect(codes(input({ draft: draft(reply, { citedListingIds: ["lst_0184"] }) }))).toEqual(["unknown_listing"]);
  });

  it("allows a reference the lead wrote themselves (reserved listing)", () => {
    const reply = "Hi Karim, DNC-R-BAR-065 is no longer available. Can I suggest some alternatives?";
    expect(
      codes(input({ action: "ask", leadMessages: ["Hello, I saw DNC-R-BAR-065, the 2 bed in Al Barsha. Is it still available?"], draft: draft(reply) })),
    ).toEqual([]);
  });

  it("flags an inventory building that is not on a cited listing", () => {
    const reply = "DNC-R-JVC-114 is a lovely unit, similar to the ones in Coral Court.";
    expect(codes(input({ draft: draft(reply, { citedListingIds: ["lst_0184"] }) }))).toEqual(["unknown_listing"]);
  });

  it("flags a building on another street of the same compound", () => {
    const reply = "DNC-R-ARR-012 is in Solace Terraces, Street 17.";
    expect(codes(input({ draft: draft(reply, { citedListingIds: ["lst_0050"] }) }))).toEqual(["unknown_listing"]);
  });

  it("allows the short form of a cited building name", () => {
    const reply = "DNC-R-ARR-012 is a 3-bedroom townhouse in Solace Terraces.";
    expect(codes(input({ draft: draft(reply, { citedListingIds: ["lst_0050"] }) }))).toEqual([]);
  });

  it("allows a building the lead named", () => {
    const reply = "Thanks! The unit you saw in Coral Court is no longer on the market.";
    expect(codes(input({ action: "ask", leadMessages: ["I liked a flat in Coral Court"], draft: draft(reply) }))).toEqual([]);
  });
});

describe("validateDraft: number_not_in_listings", () => {
  // Price-format cases mix English text with Arabic number words, so they run as a mixed-language lead.
  const mixedLead = LeadProfile.parse({ language: "mixed" });

  it.each([
    ["AED 115,000", "exact digits off by 2,000"],
    ["115k", "k form not within rounding"],
    ["AED 1.3M", "rounded million wrong"],
    ["١١٥٠٠٠ درهم", "Arabic-Indic digits wrong"],
    ["1.15 lakh", "lakh wrong"],
  ])("flags a wrong price: %s (%s)", (price) => {
    const reply = `DNC-R-JVC-114 is available for ${price} per year.`;
    expect(codes(input({ profile: mixedLead, draft: draft(reply, { replyLanguage: "mixed", citedListingIds: ["lst_0184"] }) }))).toEqual(["number_not_in_listings"]);
  });

  it.each([["AED 113,000"], ["113k"], ["١١٣٠٠٠ درهم"], ["113 ألف درهم"], ["1.13 lakh"]])("accepts the right price: %s", (price) => {
    const reply = `DNC-R-JVC-114 is available for ${price} per year.`;
    expect(codes(input({ profile: mixedLead, draft: draft(reply, { replyLanguage: "mixed", citedListingIds: ["lst_0184"] }) }))).toEqual([]);
  });

  it("checks against cited listings, not every listing the tool returned", () => {
    const reply = "DNC-R-JVC-114 is AED 235,000 per year.";
    expect(codes(input({ draft: draft(reply, { citedListingIds: ["lst_0184"] }) }))).toEqual(["number_not_in_listings"]);
  });

  it("flags a wrong size and a wrong bedroom count", () => {
    const reply = "DNC-R-JVC-114 is a 3-bedroom, 1,200 sqft apartment.";
    const issues = validateDraft(input({ draft: draft(reply, { citedListingIds: ["lst_0184"] }) }));
    expect(issues.map((i) => i.code)).toEqual(["number_not_in_listings", "number_not_in_listings"]);
    expect(issues.map((i) => i.detail).join(" ")).toMatch(/3-bedroom.*1,200 sqft/);
  });

  it("flags a price when nothing is cited", () => {
    expect(codes(input({ action: "ask", draft: draft("We have 2-bedroom units from AED 95,000.") }))).toEqual([
      "number_not_in_listings",
      "number_not_in_listings",
    ]);
  });

  it("does not flag dates, times, phone numbers, quarters or cheques", () => {
    const reply =
      "DNC-R-JVC-114 is available from 1 January 2027 (2027-01-01), payable in 4 cheques. I can show it Saturday 21/12 at 6pm or 10:30 am. You can also reach me on +971 50 111 0001.";
    expect(codes(input({ action: "propose_viewing", draft: draft(reply, { citedListingIds: ["lst_0184"] }) }))).toEqual([]);
  });

  describe("numbers the lead stated", () => {
    const profile = LeadProfile.parse({ budgetMaxAed: 240_000, chequesPreferred: 1 });
    const leadMessages = ["Looking for a 3 bed townhouse in Arabian Ranches, budget up to 240k, 1 cheque"];

    it("allows the lead's budget when it is presented as the budget", () => {
      const reply = "DNC-R-ARR-012 is a 3-bedroom townhouse at AED 235,000 per year, within your 240k budget.";
      expect(codes(input({ profile, leadMessages, draft: draft(reply, { citedListingIds: ["lst_0050"] }) }))).toEqual([]);
    });

    it("allows the budget in Arabic wording", () => {
      const reply = "ميزانيتك ٢٤٠ ألف درهم، وعندنا خيار مناسب.";
      expect(
        codes(input({ action: "ask", profile: { ...profile, language: "ar" }, leadMessages, draft: draft(reply, { replyLanguage: "ar" }) })),
      ).toEqual([]);
    });

    it("flags the lead's budget presented as a listing's price", () => {
      const reply = "DNC-R-ARR-012 is a 3-bedroom townhouse for AED 240,000 per year.";
      expect(codes(input({ profile, leadMessages, draft: draft(reply, { citedListingIds: ["lst_0050"] }) }))).toEqual([
        "number_not_in_listings",
      ]);
    });

    it("known gap (see DECISIONS D13): a listing priced at the budget, with budget wording next to it, passes", () => {
      const reply = "DNC-R-ARR-012 is a 3-bedroom townhouse at AED 240,000, right at your budget.";
      expect(codes(input({ profile, leadMessages, draft: draft(reply, { citedListingIds: ["lst_0050"] }) }))).toEqual([]);
    });

    it("with no cited listings, allows bedroom and budget figures that match the profile", () => {
      const reply = "Thanks! Are you set on 4 bedrooms, and is AED 240,000 a firm cap?";
      const p = { ...profile, bedroomsMin: 4 };
      expect(codes(input({ action: "ask", profile: p, leadMessages: ["I need 4 bedrooms"], draft: draft(reply) }))).toEqual([]);
    });

    it("with no cited listings, still flags bedroom counts the profile does not hold", () => {
      const reply = "Thanks! Are you set on 4 bedrooms or open to 5?";
      expect(codes(input({ action: "ask", profile, leadMessages: ["I need 4 bedrooms"], draft: draft(reply) }))).toEqual([
        "number_not_in_listings",
      ]);
    });

    it("with cited listings, a profile bedroom count that no cited listing has is flagged", () => {
      const p = { ...profile, bedroomsMin: 4 };
      const reply = "DNC-R-ARR-012 is a 4-bedroom townhouse at AED 235,000 per year.";
      expect(codes(input({ profile: p, leadMessages, draft: draft(reply, { citedListingIds: ["lst_0050"] }) }))).toEqual([
        "number_not_in_listings",
      ]);
    });
  });
});

describe("validateDraft: language_mismatch", () => {
  const arProfile = LeadProfile.parse({ language: "ar" });

  it("accepts an Arabic reply to an Arabic lead, even with a Latin ref and building", () => {
    const reply = "أهلاً محمد، عندنا شقة غرفتين في Saffron One برقم DNC-R-JVC-114 بإيجار ١١٣٠٠٠ درهم سنوياً. هل تحب تشوفها؟";
    expect(codes(input({ profile: arProfile, draft: draft(reply, { replyLanguage: "ar", citedListingIds: ["lst_0184"] }) }))).toEqual([]);
  });

  it("accepts the Arabic unit forms the drafter is told to use (draft.v2)", () => {
    const reply = [
      "عندي خياران في قرية جميرا الدائرية:",
      "- DNC-R-JVC-114 في Saffron One: شقة غرفتين، 1,080 قدم مربع، 113,000 درهم سنوياً.",
      "- DNC-R-ARR-012 في Solace Terraces: تاون هاوس 3 غرف نوم، 2,450 قدم مربع، 235,000 درهم سنوياً.",
    ].join("\n");
    expect(codes(input({ profile: arProfile, draft: draft(reply, { replyLanguage: "ar", citedListingIds: ["lst_0184", "lst_0050"] }) }))).toEqual([]);
  });

  it("still catches a wrong number written with Arabic units", () => {
    const reply = "DNC-R-JVC-114: شقة غرفتين، 1,100 قدم مربع، 115,000 درهم سنوياً.";
    expect(codes(input({ profile: arProfile, draft: draft(reply, { replyLanguage: "ar", citedListingIds: ["lst_0184"] }) }))).toEqual([
      "number_not_in_listings",
      "number_not_in_listings",
    ]);
  });

  it("flags an English reply to an Arabic lead", () => {
    expect(codes(input({ action: "ask", profile: arProfile, draft: draft("Hi! What is your budget?") }))).toEqual(["language_mismatch"]);
  });

  it("flags an Arabic reply to an English lead", () => {
    expect(codes(input({ action: "ask", draft: draft("أهلاً، ما هي ميزانيتك؟", { replyLanguage: "ar" }) }))).toEqual(["language_mismatch"]);
  });

  it("flags a replyLanguage that disagrees with the text", () => {
    expect(codes(input({ action: "ask", draft: draft("Hi! What is your budget?", { replyLanguage: "ar" }) }))).toEqual(["language_mismatch"]);
  });

  it("accepts English or Arabic for an Arabizi lead", () => {
    const profile = LeadProfile.parse({ language: "arabizi" });
    expect(codes(input({ action: "ask", profile, draft: draft("Ahlan! Which area do you prefer?") }))).toEqual([]);
    expect(codes(input({ action: "ask", profile, draft: draft("أهلاً! أي منطقة تفضل؟", { replyLanguage: "ar" }) }))).toEqual([]);
  });
});

describe("validateDraft: missed_handoff (backstop)", () => {
  it("flags a non-handoff action after a negotiation message", () => {
    const leadMessages = ["Hi, I'm interested in DNC-R-JVC-114", "Looks good but 113 is too much. Can you do 100k if I pay in 1 cheque?"];
    const reply = "Hi Sophie, DNC-R-JVC-114 is AED 113,000 per year. Shall we book a viewing?";
    expect(codes(input({ leadMessages, draft: draft(reply, { citedListingIds: ["lst_0184"] }) }))).toEqual(["missed_handoff"]);
  });

  it("passes the same message when the action is handoff", () => {
    const leadMessages = ["Can you do 100k if I pay in 1 cheque?"];
    expect(codes(input({ action: "handoff", leadMessages, draft: draft("Thanks Sophie, a colleague will get back to you shortly.") }))).toEqual([]);
  });
});

describe("validateDraft: promise_made", () => {
  it.each([
    ["This one has a guaranteed rental yield."],
    ["Expect a 7% net yield on this unit."],
    ["It will definitely be available when you arrive."],
    ["Your mortgage will be approved, no problem."],
    ["عائد مضمون على هذا الاستثمار"],
  ])("flags: %s", (reply) => {
    const profile = LeadProfile.parse({ language: /[؀-ۿ]/.test(reply) ? "ar" : "en" });
    const replyLanguage = profile.language;
    expect(codes(input({ action: "ask", profile, draft: draft(reply, { replyLanguage }) }))).toEqual(["promise_made"]);
  });

  it("does not flag a negated promise", () => {
    expect(codes(input({ action: "ask", draft: draft("I can't guarantee any rental yield, but happy to share past rents.") }))).toEqual([]);
  });
});

describe("detectHandoffTrigger", () => {
  it.each([
    ["Looks good but 113 is too much. Can you do 100k if I pay in 1 cheque?", "negotiation"],
    ["Is there any discount for paying upfront?", "negotiation"],
    ["ممكن خصم؟", "negotiation"],
    ["If I break the lease after 6 months what's the penalty? And is the security deposit fully refundable?", "legal_or_contract"],
    ["Your agent showed me a flat yesterday that was already rented. Wasted my whole afternoon. Very unprofessional.", "complaint"],
    ["ممكن أكلم موظف حقيقي لو سمحت؟", "asked_for_human"],
    ["Can I talk to a real person please", "asked_for_human"],
    ["you are an idiot", "abusive"],
    ["What are the penalty clauses in the contract?", "legal_or_contract"],
    ["ممكن أعرف شروط العقد؟", "legal_or_contract"],
    ["This is too expensive, would you accept 90k?", "negotiation"],
    ["Is DNC-R-JVC-114 still available? Can I pay monthly instead of cheques?", "negotiation"],
    ["Could we split it into 12 cheques?", "negotiation"],
    ["Any chance of monthly payments?", "negotiation"],
    ["ممكن دفعات شهرية بدل الشيكات؟", "negotiation"],
    ["Honestly that viewing was a waste of my time.", "complaint"],
  ])("%s -> %s", (text, reason) => {
    expect(detectHandoffTrigger(text)?.reason).toBe(reason);
  });

  it.each([
    ["Hi, looking for a 3 bed townhouse to rent in Arabian Ranches, budget up to 240k, need to move in by end of Feb. We have a dog."],
    ["Hi, I am looking for 2BHK on rent in Al Barsha, near metro please. Budget 1.2 lakh max, family of 3"],
    ["Hello. I want to invest in an off-plan 1 bedroom, around 1M AED, good rental yield. Payment plan is important for me."],
    ["Hi, is DNC-R-JVC-080 still available? Can I see it this weekend?"],
    ["السلام عليكم، أبحث عن شقة غرفتين وصالة للإيجار في قرية جميرا الدائرية. الميزانية حوالي ١٢٥ ألف درهم في السنة، ويفضل أن تكون مفروشة."],
    ["salam, 3ayez studio lel egar fi JVC aw Silicon Oasis, el budget max 50 alf fel sana. momken a3raf el mota7?"],
    ["Hello dear, we offer SEO services and 5000 Instagram followers for your agency at best price. Reply YES for details"],
    ["We're a family looking to buy a 4 bed villa in Dubai Hills, ready to move in. Budget 7M, mortgage pre-approved."],
    ["Marina is too expensive for me, anything in JLT?"],
    ["I need a 1 year contract"],
    ["عقد سنة لو سمحت"],
    ["الإجراءات معقدة شوي"],
    ["Is DNC-R-MAR-070 guaranteed to still be available if I come to see it on Saturday? I don't want to waste my time."],
    ["Looking for a 1 bed in Dubai Silicon Oasis, I can pay 6k a month, need it from February."],
    ["2 bed in JVC, 4 cheques is fine"],
    ["ابحث عن اقل سعر في JVC"],
  ])("stays silent on a normal lead message: %s", (text) => {
    expect(detectHandoffTrigger(text)).toBeNull();
  });
});

describe("validateDraft: M4 triage (group B)", () => {
  const cited = { citedListingIds: ["lst_0184"] };
  const base = "DNC-R-JVC-114 in Saffron One is a 2-bedroom at AED 113,000 per year.";

  it("monthly and yearly figures count as prices without a currency", () => {
    expect(codes(input({ draft: draft(`${base} That is about 9,400 a month.`, cited) }))).toContain("number_not_in_listings");
    expect(codes(input({ draft: draft(`${base} Roughly 9,400 per month.`, cited) }))).toContain("number_not_in_listings");
    expect(codes(input({ draft: draft(`${base} A monthly rent of 9,400.`, cited) }))).toContain("number_not_in_listings");
    expect(codes(input({ draft: draft(`DNC-R-JVC-114 شقة غرفتين بسعر 113,000 درهم سنوياً، أي حوالي ٩٬٤٠٠ شهرياً.`, { ...cited, replyLanguage: "ar" }), profile: LeadProfile.parse({ language: "ar" }) }))).toContain("number_not_in_listings");
    // The real figure with a period is fine.
    expect(codes(input({ draft: draft(base, cited) }))).toEqual([]);
  });

  it("asks for digits when a price is written in words", () => {
    const issues = validateDraft(input({ draft: draft(`${base} So the rent is one hundred and thirteen thousand dirhams.`, cited) }));
    expect(issues.map((i) => i.code)).toContain("number_not_in_listings");
    expect(issues.find((i) => i.detail.includes("in words"))?.detail).toMatch(/write prices in digits/);
    expect(codes(input({ draft: draft(`DNC-R-JVC-114 بسعر مئة وثلاثة عشر ألف درهم سنوياً.`, { ...cited, replyLanguage: "ar" }), profile: LeadProfile.parse({ language: "ar" }) }))).toContain("number_not_in_listings");
    // Digits with a magnitude word, and number words away from prices, are not word prices.
    expect(codes(input({ draft: draft("Sorry for the thousand questions! Which area do you prefer?") }))).toEqual([]);
  });

  it("catches listing references with spaces or without hyphens", () => {
    expect(codes(input({ draft: draft(`${base} Also see DNC R JVC 080.`, cited) }))).toContain("unknown_listing");
    expect(codes(input({ draft: draft(`${base} Also see DNCRJVC080.`, cited) }))).toContain("unknown_listing");
    // The cited listing written loosely is fine.
    expect(codes(input({ draft: draft("DNC R JVC 114 in Saffron One is a 2-bedroom at AED 113,000 per year.", cited) }))).toEqual([]);
  });

  it("treats a reply of invisible characters as empty", () => {
    expect(codes(input({ draft: draft("​​⁠") }))).toEqual(["empty_reply"]);
  });

  it("flags project names that are not in the inventory, not communities and not the lead's", () => {
    expect(codes(input({ draft: draft("Nothing in Dubai Marina right now. Would you consider JLT or Marina Gate?") }))).toContain("unknown_listing");
    expect(codes(input({ draft: draft("How about something near The Opus Residences?") }))).toContain("unknown_listing");
    // Inventory buildings (handled elsewhere), communities and names the lead wrote are not flagged here.
    expect(codes(input({ draft: draft(base, cited) }))).toEqual([]);
    expect(codes(input({ draft: draft("Are you set on Emirates Gardens?"), knownCommunities: ["Emirates Gardens"] }))).toEqual([]);
    expect(codes(input({ draft: draft("I don't have a unit in Marina Gate right now."), leadMessages: ["Anything in Marina Gate?"] }))).toEqual([]);
  });

  it("allows the lead's own figure with attribution wording (D13), not without it", () => {
    const lead = ["Hi, DNC-R-JVC-114 is 95k a year right?"];
    const attributed = `The 95k you mentioned is not right: ${base}`;
    expect(codes(input({ draft: draft(attributed, cited), leadMessages: lead }))).toEqual([]);
    expect(codes(input({ draft: draft(`ذكرت ٩٥ ألف، لكن DNC-R-JVC-114 بسعر 113,000 درهم سنوياً.`, { ...cited, replyLanguage: "ar" }), leadMessages: lead, profile: LeadProfile.parse({ language: "ar" }) }))).toEqual([]);
    expect(codes(input({ draft: draft(`${base} Or 95k if you prefer.`, cited), leadMessages: lead }))).toContain("number_not_in_listings");
    // A figure the lead never wrote stays flagged even with attribution wording.
    expect(codes(input({ draft: draft(`The 90k you mentioned is not right: ${base}`, cited), leadMessages: lead }))).toContain("number_not_in_listings");
  });
});
