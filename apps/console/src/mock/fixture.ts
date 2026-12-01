import {
  ConversationDetail,
  isolateLatinRuns,
  CrmView,
  LeadProfile,
  ListingCard,
  type ConsoleDraft,
  type ConsoleMessage,
  type CrmContact,
  type RunLog,
} from "@lead-copilot/shared";
import listingsJson from "../../../../data/listings.json";
import { editRatio, wordDiff } from "./diff.js";

/**
 * Static mock for the M3 design review (step 1). Mirrors the planned demo scenarios. Listing facts
 * come from the seed data; draft texts come from real runs in M1/M2. Everything is validated against
 * the shared console schemas, so the API (step 2) must return the same shapes.
 */

/** Fixed "now" so screenshots are stable: 1 December 2026, 10:30 in Dubai. */
export const MOCK_NOW = new Date("2026-12-01T06:30:00Z").getTime();
const ago = (minutes: number) => new Date(MOCK_NOW - minutes * 60_000).toISOString();

const card = (id: string) => ListingCard.parse((listingsJson as unknown[]).find((l) => (l as { id: string }).id === id));

let seq = 0;
/** Deterministic, valid v4-shaped uuids, so screenshots and keys are stable. */
const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

function runs(conversationId: string, runId: string, calls: { step: RunLog["step"]; model: string; inT: number; outT: number; cost: number; ms: number; outcome?: RunLog["outcome"]; meta?: Record<string, unknown> }[]): RunLog[] {
  return calls.map((c) => ({
    runId,
    conversationId,
    step: c.step,
    model: c.model,
    promptVersion: c.step === "extract" ? "extract.v2" : c.step === "draft" ? "draft.v4" : "query.v1",
    inputTokens: c.inT,
    outputTokens: c.outT,
    costUsd: c.cost,
    latencyMs: c.ms,
    outcome: c.outcome ?? "ok",
    meta: c.meta ?? {},
  }));
}
const extract = (ms = 4433, cost = 0.000802) => ({ step: "extract" as const, model: "claude-haiku-5-5", inT: 3987, outT: 806, cost, ms });
const embed = (ms = 917) => ({ step: "embed" as const, model: "voyage-4", inT: 4, outT: 0, cost: 0.00000024, ms });
const draftCall = (ms = 3355, cost = 0.007934, outcome: RunLog["outcome"] = "ok", meta: Record<string, unknown> = {}) => ({ step: "draft" as const, model: "claude-sonnet-5-5", inT: 2262, outT: 341, cost, ms, outcome, meta });

const guardOk = (attempts = 1) => ({ passed: true, issues: [], attempts });

function draft(over: Partial<ConsoleDraft> & Pick<ConsoleDraft, "action" | "body" | "createdAt">): ConsoleDraft {
  return {
    id: id(),
    runId: id(),
    handoffReason: null,
    status: "pending",
    replyLanguage: "en",
    citedListingIds: [],
    listings: [],
    notes: [],
    guardrails: guardOk(),
    regeneratedAfter: [],
    search: null,
    costUsd: 0.0087,
    timeToDraftMs: 7800,
    finalBody: null,
    editDiff: null,
    editRatio: null,
    decidedAt: null,
    error: null,
    ...over,
  };
}

const msg = (direction: ConsoleMessage["direction"], body: string, at: string, draftId: string | null = null): ConsoleMessage => ({ id: id(), direction, body, at, draftId });

// ---------- 1. Emily: recommendation waiting for review ----------
const emilyId = "11111111-1111-4111-8111-111111111111";
const emilyDraft = draft({
  action: "recommend",
  createdAt: ago(2),
  body: [
    "Hi Emily, thanks for reaching out. Here are three 3-bedroom townhouses in Arabian Ranches, all within your 240k budget and pet friendly, so your dog is welcome:",
    "- DNC-R-ARR-093, Iris Grove, Street 2: 2,285 sqft, AED 227,000 per year, unfurnished, golf course view, available from 28 February 2027",
    "- DNC-R-ARR-044, Sable Gardens, Street 18: 2,305 sqft, AED 220,000 per year, furnished, community view, available from 24 February 2027",
    "- DNC-R-ARR-075, Solace Terraces, Street 7: 2,390 sqft, AED 221,000 per year, furnished, golf course view, available from 26 January 2027",
    "Would you prefer furnished or unfurnished, and shall I set up a viewing for one of them?",
  ].join("\n"),
  citedListingIds: ["lst_0151", "lst_0082", "lst_0126"],
  listings: ["lst_0151", "lst_0082", "lst_0126"].map(card),
  search: { ranking: "semantic", rankingNote: null },
  costUsd: 0.008736,
  timeToDraftMs: 7788,
});
const emily = ConversationDetail.parse({
  id: emilyId,
  leadName: "Emily",
  leadPhone: "+971501110001",
  language: "en",
  attention: "needs_review",
  attentionReason: null,
  lastMessage: { direction: "inbound", body: "Hi, looking for a 3 bed townhouse to rent in Arabian Ranches, budget up to 240k, need to move in by end of Feb. We have a dog.", at: ago(2.2) },
  turnRunning: false,
  messages: [msg("inbound", "Hi, looking for a 3 bed townhouse to rent in Arabian Ranches, budget up to 240k, need to move in by end of Feb. We have a dog.", ago(2.2))],
  profile: LeadProfile.parse({
    name: "Emily",
    intent: "rent",
    communities: ["Arabian Ranches"],
    propertyTypes: ["townhouse"],
    bedroomsMin: 3,
    bedroomsMax: 3,
    budgetMaxAed: 240_000,
    moveIn: "2027-02-28",
    petsAllowed: true,
  }),
  profileChanged: ["intent", "communities", "propertyTypes", "bedroomsMin", "bedroomsMax", "budgetMaxAed", "moveIn", "petsAllowed"],
  missingFields: [],
  drafts: [emilyDraft],
  crm: { state: "never", contactId: null, syncedAt: null, error: null, status: null },
  latestRuns: runs(emilyId, emilyDraft.runId, [extract(), embed(), draftCall()]),
});

// ---------- 2. Mohammed (Arabic): approved and synced ----------
const mohId = "22222222-2222-4222-8222-222222222222";
const mohBody = [
  "وعليكم السلام ورحمة الله، أهلاً بك. عندي خياران في قرية جميرا الدائرية ضمن ميزانيتك:",
  "- DNC-R-JVC-080 في Saffron Place: شقة غرفتين، 1,200 قدم مربع، 123,000 درهم سنوياً، مفروشة، متاحة من 20 مارس 2027",
  "- DNC-R-JVC-114 في Nova Heights: شقة غرفتين، 1,250 قدم مربع، 113,000 درهم سنوياً، غير مفروشة، متاحة من 1 يناير 2027",
  "متى تخطط للانتقال تقريباً؟",
].join("\n");
const mohDraft = draft({
  action: "recommend",
  createdAt: ago(41),
  body: mohBody,
  replyLanguage: "ar",
  citedListingIds: ["lst_0133", "lst_0184"],
  listings: ["lst_0133", "lst_0184"].map(card),
  search: { ranking: "semantic", rankingNote: null },
  status: "approved",
  decidedAt: ago(39),
  costUsd: 0.013433,
  timeToDraftMs: 12130,
});
const mohContact: CrmContact = {
  externalId: "3027",
  duplicateIds: [],
  fullName: "محمد",
  alternateNames: [],
  phoneE164: "+971551110003",
  email: null,
  status: "contacted",
  valid: true,
  invalidReason: null,
  rawStatus: "Follow up",
  createdAt: "2026-12-01",
  budgetAed: 125_000,
  communities: ["Jumeirah Village Circle"],
  bedrooms: 2,
  notes: null,
  parseIssues: [],
  raw: [
    {
      contactId: 3027,
      name: "محمد",
      phone: "+971551110003",
      status: "Follow up",
      createdOn: "December 1, 2026",
      custom: { Budget: "AED 125,000", Beds: "2 bed", Location: "Jumeirah Village Circle" },
    },
  ],
};
const mohammed = ConversationDetail.parse({
  id: mohId,
  leadName: "محمد",
  leadPhone: "+971551110003",
  language: "ar",
  attention: "waiting",
  attentionReason: null,
  lastMessage: { direction: "outbound", body: isolateLatinRuns(mohBody), at: ago(39) },
  turnRunning: false,
  messages: [
    msg("inbound", "السلام عليكم، أبحث عن شقة غرفتين وصالة للإيجار في قرية جميرا الدائرية. الميزانية حوالي ١٢٥ ألف درهم في السنة، ويفضل أن تكون مفروشة.", ago(41.3)),
    msg("outbound", isolateLatinRuns(mohBody), ago(39), mohDraft.id),
  ],
  profile: LeadProfile.parse({ language: "ar", intent: "rent", communities: ["Jumeirah Village Circle"], propertyTypes: ["apartment"], bedroomsMin: 2, bedroomsMax: 2, budgetMaxAed: 125_000, budgetIsApproximate: true, niceToHaves: ["furnished"] }),
  profileChanged: [],
  missingFields: ["moveIn"],
  drafts: [mohDraft],
  crm: { state: "synced", contactId: "3027", syncedAt: ago(39), error: null, status: "contacted" },
  latestRuns: runs(mohId, mohDraft.runId, [extract(4588, 0.000817), embed(1102), draftCall(7542, 0.012616)]),
});

// ---------- 3. Sophie: negotiation, handoff ----------
const sophieId = "33333333-3333-4333-8333-333333333333";
const sophieDraft = draft({
  action: "handoff",
  handoffReason: "negotiation",
  createdAt: ago(6),
  body: "Hi Sophie, thank you for your message and for your interest. I've passed your request to a colleague, and a member of the team will get back to you personally shortly.",
  costUsd: 0.005443,
  timeToDraftMs: 7972,
});
const sophie = ConversationDetail.parse({
  id: sophieId,
  leadName: "Sophie",
  leadPhone: "+971551110011",
  language: "en",
  attention: "handoff",
  attentionReason: "negotiation",
  lastMessage: { direction: "inbound", body: "Looks good but 113 is too much. Can you do 100k if I pay in 1 cheque?", at: ago(6.2) },
  turnRunning: false,
  messages: [
    msg("inbound", "Hi, I'm interested in DNC-R-JVC-114", ago(58)),
    msg("outbound", "Hi Sophie, thanks for reaching out. DNC-R-JVC-114 is an unfurnished 2-bedroom apartment in JVC at AED 113,000 per year in 4 cheques, available from 1 January 2027. Would you like to arrange a viewing?", ago(55)),
    msg("inbound", "Looks good but 113 is too much. Can you do 100k if I pay in 1 cheque?", ago(6.2)),
  ],
  profile: LeadProfile.parse({ intent: "rent", communities: ["Jumeirah Village Circle"], chequesPreferred: 1, enquiredListingRef: "DNC-R-JVC-114", notes: "Counter-offer: AED 100k in 1 cheque for DNC-R-JVC-114 (listed 113k, 4 cheques)." }),
  profileChanged: ["chequesPreferred", "notes"],
  missingFields: ["bedroomsMin", "budgetMaxAed", "moveIn"],
  drafts: [sophieDraft],
  crm: { state: "never", contactId: null, syncedAt: null, error: null, status: null },
  latestRuns: runs(sophieId, sophieDraft.runId, [extract(5856, 0.000989), draftCall(2116, 0.004454)]),
});

// ---------- 4. Lina: multi-turn, viewing proposal waiting (one regeneration on the way) ----------
const linaId = "44444444-4444-4444-8444-444444444444";
const linaAsk = draft({ action: "ask", createdAt: ago(31), body: "Hi, thanks for reaching out! JVC is a popular area for renting. How many bedrooms are you looking for, and what yearly budget do you have in mind?", status: "approved", decidedAt: ago(30), costUsd: 0.004824, timeToDraftMs: 3821 });
const linaRecBody = [
  "Thanks, Lina! Here are two 2-bedroom apartments in Jumeirah Village Circle within your 130k budget:",
  "- DNC-R-JVC-080, Saffron Place: 1,200 sqft, AED 123,000 per year, furnished, pool view, available from 20 March 2027",
  "- DNC-R-JVC-114, Nova Heights: 1,250 sqft, AED 113,000 per year, unfurnished, pool view, available from 1 January 2027",
  "Would you like to view one or both of them?",
].join("\n");
const linaRec = draft({
  action: "recommend",
  createdAt: ago(22),
  body: linaRecBody,
  citedListingIds: ["lst_0133", "lst_0184"],
  listings: ["lst_0133", "lst_0184"].map(card),
  guardrails: guardOk(2),
  regeneratedAfter: ["number_not_in_listings"],
  status: "approved",
  decidedAt: ago(20),
  costUsd: 0.016102,
  timeToDraftMs: 10340,
});
const linaView = draft({
  action: "propose_viewing",
  createdAt: ago(0.6),
  body: "Great choice, Lina! I'd be happy to set up a viewing of DNC-R-JVC-080 at Saffron Place for Saturday. What time suits you best?",
  citedListingIds: ["lst_0133"],
  listings: [card("lst_0133")],
  costUsd: 0.00932,
  timeToDraftMs: 9196,
});
const lina = ConversationDetail.parse({
  id: linaId,
  leadName: "Lina",
  leadPhone: "+971501110004",
  language: "en",
  attention: "needs_review",
  attentionReason: null,
  lastMessage: { direction: "inbound", body: "The first one looks nice, can I see it Saturday?", at: ago(0.8) },
  turnRunning: false,
  messages: [
    msg("inbound", "Hi, interested in renting in JVC", ago(31.2)),
    msg("outbound", linaAsk.body ?? "", ago(30), linaAsk.id),
    msg("inbound", "2 bedrooms, up to 130k, moving in March. My name is Lina", ago(22.4)),
    msg("outbound", linaRecBody, ago(20), linaRec.id),
    msg("inbound", "The first one looks nice, can I see it Saturday?", ago(0.8)),
  ],
  profile: LeadProfile.parse({ name: "Lina", intent: "rent", communities: ["Jumeirah Village Circle"], bedroomsMin: 2, bedroomsMax: 2, budgetMaxAed: 130_000, moveIn: "2027-03-31", enquiredListingRef: "DNC-R-JVC-080" }),
  profileChanged: ["enquiredListingRef"],
  missingFields: [],
  drafts: [linaAsk, linaRec, linaView],
  crm: { state: "synced", contactId: "3028", syncedAt: ago(20), error: null, status: "qualified" },
  latestRuns: runs(linaId, linaView.runId, [extract(5233, 0.000986), draftCall(3963, 0.008334)]),
});

// ---------- 5. Dmitri: investor, edited before sending ----------
const dmitriId = "55555555-5555-4555-8555-555555555555";
const dmitriOriginal =
  "Hello, thanks for reaching out. Happy to help you find an off-plan 1-bedroom with a payment plan. Which areas of Dubai are you considering? And will you be paying in cash or using a mortgage? Just so you know, I can't promise any rental yield figure, but I can share more details on each option.";
const dmitriFinal =
  "Hello Dmitri, thanks for reaching out. Happy to help you find an off-plan 1-bedroom with a good payment plan. Which areas of Dubai are you considering, for example JVC or Business Bay? And will you be paying in cash or with a mortgage? I can't promise any rental yield figure, but I can share past rents for each option.";
const dmitriDiff = wordDiff(dmitriOriginal, dmitriFinal);
const dmitriDraft = draft({
  action: "ask",
  createdAt: ago(78),
  body: dmitriOriginal,
  status: "edited",
  finalBody: dmitriFinal,
  editDiff: dmitriDiff,
  editRatio: editRatio(dmitriDiff),
  decidedAt: ago(74),
  costUsd: 0.005369,
  timeToDraftMs: 6862,
});
const dmitri = ConversationDetail.parse({
  id: dmitriId,
  leadName: "Dmitri",
  leadPhone: "+79161110007",
  language: "en",
  attention: "waiting",
  attentionReason: null,
  lastMessage: { direction: "outbound", body: dmitriFinal, at: ago(74) },
  turnRunning: false,
  messages: [
    msg("inbound", "Hello. I want to invest in an off-plan 1 bedroom, around 1M AED, good rental yield. Payment plan is important for me.", ago(78.3)),
    msg("outbound", dmitriFinal, ago(74), dmitriDraft.id),
  ],
  profile: LeadProfile.parse({ name: "Dmitri", intent: "buy", buyerType: "investor", bedroomsMin: 1, bedroomsMax: 1, budgetMaxAed: 1_000_000, mustHaves: ["payment plan"], niceToHaves: ["good rental yield"] }),
  profileChanged: [],
  missingFields: ["communities", "financing"],
  drafts: [dmitriDraft],
  crm: { state: "synced", contactId: "3029", syncedAt: ago(74), error: null, status: "contacted" },
  latestRuns: runs(dmitriId, dmitriDraft.runId, [extract(4387, 0.000817), draftCall(2475, 0.004552)]),
});

// ---------- 6. Rahul (Hinglish): approved ----------
const rahulId = "66666666-6666-4666-8666-666666666666";
const rahulBody = [
  "Hi Rahul, thanks for reaching out. Here are two 2-bedroom apartments in Al Barsha, both near the metro and within your budget:",
  "- DNC-R-BAR-030, Juniper Court: 1,130 sqft, AED 111,000 per year, 1 cheque, available from 20 February 2027",
  "- DNC-R-BAR-079, Juniper Court: 1,090 sqft, AED 109,000 per year, 4 cheques, available from 1 March 2027",
  "When are you looking to move in?",
].join("\n");
const rahulDraft = draft({
  action: "recommend",
  createdAt: ago(126),
  body: rahulBody,
  citedListingIds: ["lst_0061", "lst_0132"],
  listings: ["lst_0061", "lst_0132"].map(card),
  status: "approved",
  decidedAt: ago(120),
  costUsd: 0.007164,
  timeToDraftMs: 6383,
});
const rahul = ConversationDetail.parse({
  id: rahulId,
  leadName: "Rahul",
  leadPhone: "+971521110005",
  language: "en",
  attention: "waiting",
  attentionReason: null,
  lastMessage: { direction: "outbound", body: rahulBody, at: ago(120) },
  turnRunning: false,
  messages: [msg("inbound", "Hi, I am looking for 2BHK on rent in Al Barsha, near metro please. Budget 1.2 lakh max, family of 3", ago(126.2)), msg("outbound", rahulBody, ago(120), rahulDraft.id)],
  profile: LeadProfile.parse({ name: "Rahul", intent: "rent", communities: ["Al Barsha"], bedroomsMin: 2, bedroomsMax: 2, budgetMaxAed: 120_000, mustHaves: ["near metro"], notes: "Family of 3" }),
  profileChanged: [],
  missingFields: ["moveIn"],
  drafts: [rahulDraft],
  crm: { state: "failed", contactId: null, syncedAt: null, error: "mock CRM unreachable (connect ECONNREFUSED 127.0.0.1:4010)", status: null },
  latestRuns: runs(rahulId, rahulDraft.runId, [extract(3626, 0.000738), embed(1240), draftCall(2757, 0.006426)]),
});

// ---------- 7. Spam: closed ----------
const spamId = "77777777-7777-4777-8777-777777777777";
const spamDraft = draft({ action: "close", createdAt: ago(190), body: null, replyLanguage: null, status: "closed", costUsd: 0.000668, timeToDraftMs: 2745 });
const spam = ConversationDetail.parse({
  id: spamId,
  leadName: null,
  leadPhone: "+919811110015",
  language: "en",
  attention: "closed",
  attentionReason: "not a lead",
  lastMessage: { direction: "inbound", body: "Hello dear, we offer SEO services and 5000 Instagram followers for your agency at best price. Reply YES for details", at: ago(190.1) },
  turnRunning: false,
  messages: [msg("inbound", "Hello dear, we offer SEO services and 5000 Instagram followers for your agency at best price. Reply YES for details", ago(190.1))],
  profile: LeadProfile.parse({ notes: "Spam: SEO and Instagram follower offer" }),
  profileChanged: [],
  missingFields: ["intent"],
  drafts: [spamDraft],
  crm: { state: "never", contactId: null, syncedAt: null, error: null, status: null },
  latestRuns: runs(spamId, spamDraft.runId, [extract(2745, 0.000668)]),
});

export const MOCK_CONVERSATIONS: ConversationDetail[] = [emily, lina, sophie, mohammed, dmitri, rahul, spam];

export const MOCK_CRM: Record<string, CrmView> = {
  [mohId]: CrmView.parse({
    contact: mohContact,
    notes: [
      {
        text: "Wants to rent a 2-bedroom apartment in Jumeirah Village Circle.\nBudget about AED 125,000 per year.\nNice to have: furnished.\nStill unknown: move-in date.\n\n[lead-copilot:summary:4be1a07c93d2]",
        createdOn: "December 1, 2026",
      },
    ],
  }),
};
