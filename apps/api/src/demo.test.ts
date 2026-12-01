import { ConversationDetail, ConversationSummary } from "@lead-copilot/shared";
import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import { harness, postJson, postWebhook, resetDb, scriptedLlm, waPayload, type Harness } from "../test/helpers.js";
import { connectDb } from "./db.js";
import { DemoState, exportDemoState, loadDemoState } from "./demo.js";

const url = inject("apiTestDatabaseUrl");
const ARR = { action: "recommend" as const, intent: "rent" as const, communities: ["Arabian Ranches"], bedroomsMin: 3, bedroomsMax: 3, budgetMaxAed: 240_000, petsAllowed: "yes" as const };
const GOOD = { reply: "Hi! DNC-R-ARR-093 in Iris Grove, Street 2 is a 3-bedroom townhouse at AED 227,000 per year.", replyLanguage: "en" as const, citedListingIds: ["lst_0151"], proposedViewingSlots: [] };
const list = async (h: Harness) => z.array(ConversationSummary).parse(await (await h.request("/api/conversations")).json());
const detail = async (h: Harness, id: string) => ConversationDetail.parse(await (await h.request(`/api/conversations/${id}`)).json());

describe.skipIf(!url)("demo state", () => {
  let h: Harness | null = null;
  beforeEach(async () => {
    const sql = connectDb(url as string, { max: 1 });
    await resetDb(sql);
    await sql.end();
  });
  afterEach(async () => {
    await h?.close();
    h = null;
  });

  /** Two conversations: Emily approved (synced to the CRM), Lina pending. */
  async function record(h: Harness): Promise<DemoState> {
    await postWebhook(h.app, waPayload("+971501110001", "3 bed in Arabian Ranches, 240k, dog", { name: "Emily" }));
    await postWebhook(h.app, waPayload("+971501110002", "3 bed in Arabian Ranches too", { name: "Lina" }));
    await h.deps.runner.idle();
    const [emily, lina] = ["+971501110001", "+971501110002"];
    const cs = await list(h);
    const e = cs.find((c) => c.leadPhone === emily)!;
    const l = cs.find((c) => c.leadPhone === lina)!;
    const d = await detail(h, e.id);
    await postJson(h, `/api/drafts/${d.drafts[0]!.id}/approve`);
    return DemoState.parse(JSON.parse(JSON.stringify(await exportDemoState(h.sql, h.deps.config.agencyId, [{ id: e.id, key: "emily", endMinutesAgo: 30 }, { id: l.id, key: "lina", endMinutesAgo: 2 }], 0.02))));
  }

  it("loads the same state twice, shifted to now, with links, runs and the CRM sync replayed", async () => {
    h = harness(url as string, scriptedLlm({ extract: () => ARR, draft: () => GOOD }).client);
    const state = await record(h);
    expect(state.conversations.map((c) => [c.key, c.crmSync])).toEqual([["emily", true], ["lina", false]]);

    const now = Date.parse("2027-03-10T12:00:00Z");
    const snapshot = async () => {
      const cs = await list(h!);
      return Promise.all(cs.map(async (c) => ({ ...c, d: await detail(h!, c.id) })));
    };
    const r1 = await loadDemoState({ sql: h.sql, crm: h.deps.crm ?? null }, h.deps.config.agencyId, state, now);
    expect(r1).toEqual({ conversations: 2, crmSynced: 1, crmFailed: [] });
    const first = await snapshot();
    await loadDemoState({ sql: h.sql, crm: h.deps.crm ?? null }, h.deps.config.agencyId, state, now);
    const second = await snapshot();
    const strip = (x: typeof first) => x.map(({ d, ...c }) => ({ ...c, d: { ...d, crm: { ...d.crm, syncedAt: null } } }));
    expect(strip(second)).toEqual(strip(first));

    const emily = first.find((c) => c.leadName === "Emily")!;
    const lina = first.find((c) => c.leadName === "Lina")!;
    expect(Date.parse(emily.lastMessage.at)).toBe(now - 30 * 60_000);
    expect(Date.parse(lina.lastMessage.at)).toBe(now - 2 * 60_000);
    expect(emily.d.messages.at(-1)).toMatchObject({ direction: "outbound", draftId: emily.d.drafts[0]!.id });
    expect(emily.d.crm.state).toBe("synced");
    expect(emily.d.latestRuns.length).toBeGreaterThan(0);
    expect(lina).toMatchObject({ attention: "needs_review" });
    expect(h.crm!.records()).toHaveLength(1); // the second load updated the contact, never duplicated it
  });

  it("resets from the console only in demo mode", async () => {
    h = harness(url as string, scriptedLlm().client);
    expect((await postJson(h, "/api/demo/reset")).status).toBe(404);
    expect(await (await h.request("/api/auth/me")).json()).toEqual({ ok: true, demoMode: false });
    const calls: number[] = [];
    const demo = harness(url as string, scriptedLlm().client, {}, undefined, { app: { resetDemo: async () => (calls.push(1), { conversations: 7, crmSynced: 5, crmFailed: [] }) } });
    try {
      expect(await postJson(demo, "/api/demo/reset")).toEqual({ status: 200, body: { conversations: 7, crmSynced: 5, crmFailed: [] } });
      expect((await demo.app.request("/api/demo/reset", { method: "POST" })).status).toBe(401);
      expect(calls).toHaveLength(1);
    } finally {
      await demo.close();
    }
  });
});
