import { ConversationDetail, ConversationSummary, CrmView, FSI, RunsSummary } from "@lead-copilot/shared";
import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import { harness, postJson, postWebhook, resetDb, scriptedLlm, waPayload, type Harness, type HarnessOptions } from "../test/helpers.js";
import { connectDb } from "./db.js";
import { createRateLimiter } from "./ratelimit.js";
import { costToday } from "./summary.js";
import { editDiff } from "./decisions.js";

const url = inject("apiTestDatabaseUrl");
const EMILY = "+971501110001";
const ARR = { action: "recommend" as const, intent: "rent" as const, communities: ["Arabian Ranches"], bedroomsMin: 3, bedroomsMax: 3, budgetMaxAed: 240_000, petsAllowed: "yes" as const };
const GOOD = {
  reply: "Hi Emily! DNC-R-ARR-093 in Iris Grove, Street 2 is a 3-bedroom townhouse at AED 227,000 per year.",
  replyLanguage: "en" as const,
  citedListingIds: ["lst_0151"],
  proposedViewingSlots: [],
};

const detail = async (h: Harness, id: string) => ConversationDetail.parse(await (await h.request(`/api/conversations/${id}`)).json());
const list = async (h: Harness) => z.array(ConversationSummary).parse(await (await h.request("/api/conversations")).json());

describe.skipIf(!url)("decisions, CRM sync, summary, auth, limits", () => {
  let h: Harness | null = null;
  const open = (llm = scriptedLlm({ extract: () => ARR, draft: () => GOOD }), extra = {}, opts: HarnessOptions = {}) => (h = harness(url as string, llm.client, extra, undefined, opts));

  /** One lead message through a full turn; returns the conversation and its pending draft. */
  async function turn(h: Harness, phone = EMILY, body = "3 bed townhouse in Arabian Ranches, up to 240k, we have a dog", name = "Emily") {
    await postWebhook(h.app, waPayload(phone, body, { name }));
    await h.deps.runner.idle();
    const c = (await list(h)).find((x) => x.leadPhone === phone)!;
    const d = await detail(h, c.id);
    return { c, d, draft: d.drafts.at(-1)! };
  }

  beforeEach(async () => {
    const sql = connectDb(url as string, { max: 1 });
    await resetDb(sql);
    await sql.end();
  });
  afterEach(async () => {
    await h?.close();
    h = null;
  });

  describe("approve", () => {
    it("sends the draft, marks it approved, syncs the CRM, and refuses a second decision", async () => {
      const h = open();
      const { c, draft } = await turn(h);
      const res = await postJson(h, `/api/drafts/${draft.id}/approve`);
      expect(res.status).toBe(200);
      expect(res.body["crm"]).toMatchObject({ ok: true, created: true, notesAdded: 1 });

      const d = await detail(h, c.id);
      expect(d.drafts.at(-1)?.status).toBe("approved");
      expect(d.messages.at(-1)).toMatchObject({ direction: "outbound", body: GOOD.reply, draftId: draft.id });
      expect(d.attention).toBe("waiting");
      // No move-in date yet (required for rent), so the lead is "contacted", not yet "qualified".
      expect(d.crm).toMatchObject({ state: "synced", status: "contacted" });
      expect(h.crm!.records()).toHaveLength(1);
      expect(h.crm!.notes()[0]?.text).toContain("Wants to rent a 3-bedroom in Arabian Ranches.");

      expect((await postJson(h, `/api/drafts/${draft.id}/approve`)).status).toBe(409);
      expect((await postJson(h, `/api/drafts/${draft.id}/reject`)).status).toBe(409);
      expect(h.events.map((e) => e.type)).toContain("crm.synced");
    });

    it("isolates Latin runs in an Arabic reply when it is sent, after the guardrails", async () => {
      const ar = {
        reply: "عندي شقة غرفتين في Saffron Place برقم DNC-R-JVC-080 بسعر 123,000 درهم سنوياً.",
        replyLanguage: "ar" as const,
        citedListingIds: ["lst_0133"],
        proposedViewingSlots: [],
      };
      const h = open(
        scriptedLlm({
          extract: () => ({ action: "recommend", intent: "rent", language: "ar", communities: ["Jumeirah Village Circle"], bedroomsMin: 2, bedroomsMax: 2, budgetMaxAed: 125_000 }),
          draft: () => ar,
        }),
      );
      const { c, draft } = await turn(h, "+971551110003", "أبحث عن شقة غرفتين في قرية جميرا الدائرية، الميزانية ١٢٥ ألف", "محمد");
      expect(draft.body).toBe(ar.reply); // stored clean: what the guardrails checked
      await postJson(h, `/api/drafts/${draft.id}/approve`);
      const sent = (await detail(h, c.id)).messages.at(-1)!.body;
      expect(sent).toContain(`${FSI}Saffron Place`);
      expect(sent).toContain(`${FSI}DNC-R-JVC-080`);
    });

    it("refuses to approve a handoff that has no draft", async () => {
      const h = open(scriptedLlm({ extract: () => ARR, draft: () => "not json" }));
      const { draft } = await turn(h);
      expect(draft.body).toBeNull();
      expect((await postJson(h, `/api/drafts/${draft.id}/approve`)).status).toBe(422);
    });
  });

  describe("edit", () => {
    it("sends the edited text, stores a word diff and ratio, and warns about numbers the guardrails would flag", async () => {
      const h = open();
      const { c, draft } = await turn(h);
      const edited = GOOD.reply.replace("AED 227,000", "AED 225,000").replace("Hi Emily!", "Hi Emily, great news!");
      const res = await postJson(h, `/api/drafts/${draft.id}/edit`, { body: edited });
      expect(res.status).toBe(200);
      expect(res.body["warnings"]).toEqual([{ code: "number_not_in_listings", detail: expect.stringContaining("225,000") }]);

      const d = await detail(h, c.id);
      const decided = d.drafts.at(-1)!;
      expect(decided).toMatchObject({ status: "edited", finalBody: edited, body: GOOD.reply });
      expect(decided.editRatio).toBeGreaterThan(0);
      expect(decided.editRatio).toBeLessThan(0.5);
      expect(decided.editDiff?.filter((p) => p.op === "insert").map((p) => p.text.trim())).toEqual(expect.arrayContaining(["225"]));
      expect(d.messages.at(-1)?.body).toBe(edited);
    });

    it("sends a reply written from scratch for a handoff without a draft", async () => {
      const h = open(scriptedLlm({ extract: () => ({ action: "handoff", handoffReason: "negotiation" }), draft: () => "not json" }));
      const { c, draft } = await turn(h, EMILY, "Can you do 200k?");
      expect(draft).toMatchObject({ action: "handoff", body: null });
      const reply = "Thanks Emily, a colleague will call you about the price today.";
      expect((await postJson(h, `/api/drafts/${draft.id}/edit`, { body: reply })).status).toBe(200);
      const decided = (await detail(h, c.id)).drafts.at(-1)!;
      expect(decided).toMatchObject({ status: "edited", finalBody: reply, editRatio: 1 });
    });

    it("checks text while it is being edited, without sending or deciding anything", async () => {
      const h = open();
      const { c, draft } = await turn(h);
      const res = await postJson(h, `/api/drafts/${draft.id}/check`, { body: GOOD.reply.replace("227,000", "225,000") });
      expect(res.body["warnings"]).toEqual([{ code: "number_not_in_listings", detail: expect.stringContaining("225,000") }]);
      expect((await postJson(h, `/api/drafts/${draft.id}/check`, { body: GOOD.reply })).body["warnings"]).toEqual([]);
      const d = await detail(h, c.id);
      expect(d.drafts.at(-1)?.status).toBe("pending");
      expect(d.messages.filter((m) => m.direction === "outbound")).toHaveLength(0);
    });

    it("rejects an empty reply", async () => {
      const h = open();
      const { draft } = await turn(h);
      expect((await postJson(h, `/api/drafts/${draft.id}/edit`, { body: "   " })).status).toBe(422);
    });
  });

  describe("reject", () => {
    it("rejects without sending anything, keeping the reason", async () => {
      const h = open();
      const { c, draft } = await turn(h);
      expect((await postJson(h, `/api/drafts/${draft.id}/reject`, { reason: "wrong community" })).status).toBe(200);
      const d = await detail(h, c.id);
      expect(d.drafts.at(-1)?.status).toBe("rejected");
      expect(d.messages.filter((m) => m.direction === "outbound")).toHaveLength(0);
      const [row] = await h.sql<{ reason: string }[]>`SELECT reject_reason AS reason FROM drafts WHERE id = ${draft.id}`;
      expect(row?.reason).toBe("wrong community");
      expect(d.crm.state).toBe("never");
    });
  });

  describe("CRM", () => {
    it("approves even when the CRM is down, stores the error, and syncs on retry", async () => {
      const h = open(undefined, {}, { crm: "down" });
      const { c, draft } = await turn(h);
      const res = await postJson(h, `/api/drafts/${draft.id}/approve`);
      expect(res.status).toBe(200);
      expect(res.body["crm"]).toMatchObject({ ok: false, error: expect.stringContaining("ECONNREFUSED") });
      const d = await detail(h, c.id);
      expect(d.drafts.at(-1)?.status).toBe("approved");
      expect(d.crm).toMatchObject({ state: "failed", error: expect.stringContaining("ECONNREFUSED") });

      // The CRM comes back: the same conversation, a working adapter.
      const up = harness(url as string, scriptedLlm().client, {}, undefined, { crm: "up" });
      try {
        expect((await postJson(up, `/api/conversations/${c.id}/crm/sync`)).status).toBe(200);
        expect((await detail(up, c.id)).crm).toMatchObject({ state: "synced", error: null });
      } finally {
        await up.close();
      }
    });

    it("shows the CRM record (normalized, raw inside) and the notes Lead Copilot wrote", async () => {
      const h = open();
      const { c, draft } = await turn(h);
      await postJson(h, `/api/drafts/${draft.id}/approve`);
      const view = CrmView.parse(await (await h.request(`/api/conversations/${c.id}/crm`)).json());
      expect(view.contact).toMatchObject({ phoneE164: EMILY, budgetAed: 240_000, communities: ["Arabian Ranches"], bedrooms: 3 });
      expect(view.contact?.raw).toHaveLength(1);
      expect(view.notes).toHaveLength(1);
    });
  });

  describe("runs summary", () => {
    it("counts turns, actions, edits, regenerations with details, and cost per conversation", async () => {
      let n = 0;
      const h = open(
        scriptedLlm({
          extract: (p) => (JSON.stringify(p.messages).includes("discount") ? { action: "handoff", handoffReason: "negotiation" } : ARR),
          // The first draft names a wrong price and is regenerated; the rest pass. A handoff gets a holding message.
          draft: (p) =>
            JSON.stringify(p.messages).includes("<action>handoff")
              ? { reply: "Thanks Sam, a colleague will get back to you shortly.", replyLanguage: "en", citedListingIds: [], proposedViewingSlots: [] }
              : ++n === 1
                ? { ...GOOD, reply: GOOD.reply.replace("227,000", "229,000") }
                : GOOD,
        }),
      );
      const a = await turn(h, EMILY);
      const b = await turn(h, "+971501110002", "3 bed in Arabian Ranches up to 240k with a dog", "Lina");
      await turn(h, "+971501110003", "Any discount?", "Sam");
      await postJson(h, `/api/drafts/${a.draft.id}/approve`);
      await postJson(h, `/api/drafts/${b.draft.id}/edit`, { body: GOOD.reply + " Shall I book a viewing?" });

      const s = RunsSummary.parse(await (await h.request("/api/runs/summary?hours=24")).json());
      expect(s.conversations).toBe(3);
      expect(s.turns).toBe(3);
      expect(s.actionMix).toMatchObject({ recommend: 2, handoff: 1 });
      expect(s.handoffRate).toBeCloseTo(1 / 3);
      expect(s.editRate).toBeCloseTo(1 / 2);
      expect(s.guardrailRegenerationRate).toBeCloseTo(1 / 3);
      expect(s.guardrailFailures.byCode).toEqual([{ code: "number_not_in_listings", count: 1 }]);
      expect(s.guardrailFailures.recent[0]).toMatchObject({ leadName: "Emily", code: "number_not_in_listings", detail: expect.stringContaining("229,000") });
      expect(s.costPerConversation).toHaveLength(3);
      expect(s.costTotalUsd).toBeCloseTo(s.costPerConversation.reduce((x, c) => x + c.costUsd, 0), 8);
      expect(s.timeToFirstDraft.samplesMs).toHaveLength(3);
      expect(s.timeToFirstDraft.p95Ms).toBeGreaterThanOrEqual(s.timeToFirstDraft.p50Ms);
    });
  });

  describe("auth", () => {
    it("requires a session for everything but health, login and the signed webhook", async () => {
      const h = open();
      for (const path of ["/api/conversations", "/api/runs/summary", "/events"]) expect((await h.app.request(path)).status, path).toBe(401);
      expect((await h.app.request("/api/drafts/00000000-0000-4000-8000-000000000000/approve", { method: "POST" })).status).toBe(401);
      expect((await h.app.request("/api/health")).status).toBe(200);
      expect((await postWebhook(h.app, waPayload(EMILY, "Hi"))).status).toBe(200);
    });

    it("logs in with the passcode, and out again", async () => {
      const h = open();
      const login = (passcode: string) => h.app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ passcode }), headers: { "content-type": "application/json" } });
      expect((await login("wrong")).status).toBe(401);
      expect((await login("second-door")).status).toBe(200);
      const ok = await login("open-sesame");
      expect(ok.status).toBe(200);
      const cookie = ok.headers.get("set-cookie") ?? "";
      expect(cookie).toMatch(/lc_session=[^;]+; Max-Age=43200; Path=\/; HttpOnly; SameSite=Lax/);
      const session = cookie.split(";")[0]!;
      expect((await h.app.request("/api/auth/me", { headers: { cookie: session } })).status).toBe(200);
      expect((await h.app.request("/api/conversations", { headers: { cookie: session } })).status).toBe(200);
      expect((await h.app.request("/api/conversations", { headers: { cookie: "lc_session=forged.value" } })).status).toBe(401);
      const out = await h.app.request("/api/auth/logout", { method: "POST", headers: { cookie: session } });
      expect(out.headers.get("set-cookie")).toMatch(/lc_session=;.*Max-Age=0/);
    });

    it("lets a console session post to the webhook without a signature (the lead simulator)", async () => {
      const h = open();
      const raw = JSON.stringify(waPayload(EMILY, "Hi from the simulator"));
      const res = await h.request("/webhooks/whatsapp", { method: "POST", body: raw, headers: { "content-type": "application/json" } });
      expect(res.status).toBe(200);
      await h.deps.runner.idle();
      expect(await list(h)).toHaveLength(1);
    });
  });

  describe("limits", () => {
    it("rate-limits login attempts and webhook messages per IP", async () => {
      const h = open(undefined, {}, { app: { limits: { login: createRateLimiter(5, 60_000), webhook: createRateLimiter(3, 60_000) } } });
      const login = () => h.app.request("/api/auth/login", { method: "POST", body: JSON.stringify({ passcode: "x" }), headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" } });
      for (let i = 0; i < 5; i++) expect((await login()).status).toBe(401);
      const blocked = await login();
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
      for (let i = 0; i < 3; i++) expect((await postWebhook(h.app, waPayload(EMILY, `m${i}`))).status).toBe(200);
      expect((await postWebhook(h.app, waPayload(EMILY, "one too many"))).status).toBe(429);
    });

    it("coalesces a burst into one turn when turns are spaced (one per conversation per interval)", async () => {
      const llm = scriptedLlm({ extract: () => ARR, draft: () => GOOD });
      const h = open(llm, { minTurnIntervalMs: 400 });
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      await h.deps.runner.idle();
      await postWebhook(h.app, waPayload(EMILY, "3 bed"));
      await postWebhook(h.app, waPayload(EMILY, "in Arabian Ranches"));
      await h.deps.runner.idle();
      expect(llm.calls.filter((x) => x.kind === "extract")).toHaveLength(2);
    });

    it("stops calling the models past the daily budget and says so", async () => {
      const llm = scriptedLlm();
      const h = open(llm, { canRun: async () => ({ ok: false, reason: "Daily demo budget reached" }) });
      const { c, draft } = await turn(h);
      expect(llm.calls).toHaveLength(0);
      expect(draft).toMatchObject({ action: "handoff", body: null, error: "Daily demo budget reached" });
      expect(c).toMatchObject({ attention: "handoff", attentionReason: "Daily demo budget reached" });
    });

    it("sums today's model cost for the budget check", async () => {
      const h = open();
      await turn(h);
      const today = await costToday(h.sql);
      const [row] = await h.sql<{ usd: number }[]>`SELECT sum(cost_usd)::float8 AS usd FROM agent_runs`;
      expect(today).toBeCloseTo(row?.usd ?? 0, 8);
      expect(today).toBeGreaterThan(0);
    });
  });
});

describe("editDiff", () => {
  it("diffs by words, keeping whitespace, and measures the share changed", () => {
    const { parts, ratio } = editDiff("can share more details for each", "can share past rents for each");
    expect(parts.filter((p) => p.op === "delete").map((p) => p.text)).toEqual(["more details"]);
    expect(parts.filter((p) => p.op === "insert").map((p) => p.text)).toEqual(["past rents"]);
    expect(ratio).toBeGreaterThan(0.3);
    expect(editDiff("same text", "same text").ratio).toBe(0);
    expect(editDiff("", "all new").ratio).toBe(1);
  });
});
