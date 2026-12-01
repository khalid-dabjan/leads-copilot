import { describe, expect, it } from "vitest";
import { draft } from "./draft.js";
import { createLoggedClient } from "./llm/logging.js";
import { DRAFT_PROMPT_VERSION } from "./prompts/draft.js";
import { fakeClient } from "./testing/fake-client.js";
import { TEST_RUN_ID, TEST_TODAY, arrCard, emptyProfile, inbound, testAgency, testConfig } from "./testing/fixtures.js";

const baseInput = {
  runId: TEST_RUN_ID,
  conversationId: null,
  today: TEST_TODAY,
  agency: testAgency,
  profile: emptyProfile,
  action: "recommend" as const,
  handoffReason: null,
  missingFields: [],
  listings: [arrCard],
  notes: ["DNC-R-BAR-065 is reserved and no longer available"],
  messages: [inbound("3 bed townhouse in Arabian Ranches, up to 240k, we have a dog")],
};

const good = { reply: "Hi! DNC-R-ARR-151 is a 3-bedroom townhouse at AED 227,000 per year.", replyLanguage: "en", citedListingIds: ["lst_0151"], proposedViewingSlots: [] };

describe("draft", () => {
  it("calls the smart tier with the tone guide, formatted listings and notes", async () => {
    const client = fakeClient([JSON.stringify(good)]);
    const r = await draft(createLoggedClient(client), testConfig, baseInput);
    expect(r.ok).toBe(true);
    const req = client.requests[0]!;
    expect(req.model).toBe("claude-sonnet-5-5");
    expect(req.output_config?.format?.type).toBe("json_schema");
    expect(String(req.system)).toContain("Warm, concise and professional.");
    const user = JSON.stringify(req.messages);
    expect(user).toContain("AED 227,000 per year");
    expect(user).toContain("2,450 sqft");
    expect(user).toContain('\\"petsAllowed\\": true');
    expect(user).toContain("DNC-R-BAR-065 is reserved");
    expect(user).not.toContain("previous_attempt_rejected");
    expect(r.logs[0]).toMatchObject({ step: "draft", promptVersion: DRAFT_PROMPT_VERSION, meta: { draftAttempt: 1 } });
  });

  it("passes previous guardrail issues on a regeneration", async () => {
    const client = fakeClient([JSON.stringify(good)]);
    await draft(createLoggedClient(client), testConfig, {
      ...baseInput,
      draftAttempt: 2,
      previousIssues: [{ code: "number_not_in_listings", detail: '"AED 230,000" (price) does not match any cited listing' }],
    });
    const user = JSON.stringify(client.requests[0]?.messages);
    expect(user).toContain("previous_attempt_rejected");
    expect(user).toContain("number_not_in_listings");
  });

  it("sends at most 3 listings", async () => {
    const client = fakeClient([JSON.stringify(good)]);
    const many = ["a", "b", "c", "d"].map((x) => ({ ...arrCard, id: `lst_${x}` }));
    await draft(createLoggedClient(client), testConfig, { ...baseInput, listings: many });
    const user = JSON.stringify(client.requests[0]?.messages);
    expect(user).toContain("lst_c");
    expect(user).not.toContain("lst_d");
  });

  it("fails after two invalid replies", async () => {
    const r = await draft(createLoggedClient(fakeClient(['{"reply":""}', "{}"])), testConfig, baseInput);
    expect(r.ok).toBe(false);
    expect(r.logs).toHaveLength(2);
  });
});
