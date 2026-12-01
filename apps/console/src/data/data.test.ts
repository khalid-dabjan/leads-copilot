import { extractInboundTexts, WhatsAppInbound } from "@lead-copilot/shared";
import { describe, expect, it } from "vitest";
import { whatsappPayload } from "./client.js";
import { queriesFor } from "./events.js";

describe("whatsappPayload", () => {
  it("builds a payload the webhook accepts, with a fresh message id each time", () => {
    const a = WhatsAppInbound.parse(whatsappPayload("+971501110001", "Emily", "Hi, 3 bed in Arabian Ranches?"));
    const b = whatsappPayload("+971501110001", "Emily", "Hi again");
    expect(extractInboundTexts(a)).toEqual([expect.objectContaining({ fromE164: "+971501110001", name: "Emily", body: "Hi, 3 bed in Arabian Ranches?" })]);
    expect(a.entry[0]?.changes[0]?.value.messages?.[0]?.id).not.toBe(b.entry[0]?.changes[0]?.value.messages?.[0]?.id);
  });
});

describe("queriesFor", () => {
  it("marks the list, the summary and the conversation stale; the CRM record only on a sync", () => {
    expect(queriesFor({ type: "draft.updated", conversationId: "c1" })).toEqual([["conversations"], ["summary"], ["conversation", "c1"]]);
    expect(queriesFor({ type: "crm.synced", conversationId: "c1" })).toContainEqual(["crm", "c1"]);
  });
});
