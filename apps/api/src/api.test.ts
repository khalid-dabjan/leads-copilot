import { ConversationDetail, ConversationSummary } from "@lead-copilot/shared";
import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import { gate, harness, postWebhook, resetDb, scriptedLlm, waPayload, type Harness } from "../test/helpers.js";
import { connectDb } from "./db.js";
import { upsertConversation } from "./repo/conversations.js";
import { insertInbound } from "./repo/messages.js";

const url = inject("apiTestDatabaseUrl");
const skipReason = inject("apiSkipReason");
if (skipReason) console.warn(`Skipping API tests: ${skipReason}`);

const EMILY = "+971501110001";
const json = async (h: Harness, path: string) => (await h.request(path)).json() as Promise<unknown>;
const detail = async (h: Harness, id: string) => ConversationDetail.parse(await json(h, `/api/conversations/${id}`));
const list = async (h: Harness) => z.array(ConversationSummary).parse(await json(h, "/api/conversations"));

describe.skipIf(!url)("API core", () => {
  let h: Harness | null = null;
  const open = (llm = scriptedLlm(), extra = {}) => (h = harness(url as string, llm.client, extra));

  beforeEach(async () => {
    const sql = connectDb(url as string, { max: 1 });
    await resetDb(sql);
    await sql.end();
  });
  afterEach(async () => {
    await h?.close();
    h = null;
  });

  describe("webhook", () => {
    it("stores the message, runs a turn, and persists profile, draft and RunLogs", async () => {
      const llm = scriptedLlm({ extract: () => ({ action: "ask", intent: "rent", communities: ["Jumeirah Village Circle"] }) });
      const h = open(llm);
      const res = await postWebhook(h.app, waPayload(EMILY, "Hi, interested in renting in JVC", { name: "Emily" }));
      expect(res).toEqual({ status: 200, body: { stored: 1, duplicates: 0 } });
      await h.deps.runner.idle();

      const [summary] = await list(h);
      expect(summary).toMatchObject({ leadName: "Emily", leadPhone: EMILY, attention: "needs_review", turnRunning: false });
      const d = await detail(h, summary!.id);
      expect(d.messages.map((m) => m.direction)).toEqual(["inbound"]);
      expect(d.profile).toMatchObject({ intent: "rent", communities: ["Jumeirah Village Circle"] });
      expect(d.profileChanged).toEqual(expect.arrayContaining(["intent", "communities"]));
      expect(d.missingFields).toEqual(["bedroomsMin", "budgetMaxAed", "moveIn"]);
      expect(d.drafts).toHaveLength(1);
      expect(d.drafts[0]).toMatchObject({ action: "ask", status: "pending", body: expect.stringContaining("bedrooms") });
      expect(d.drafts[0]?.timeToDraftMs).toBeGreaterThanOrEqual(0);
      expect(d.latestRuns.map((r) => [r.step, r.conversationId])).toEqual([
        ["extract", d.id],
        ["draft", d.id],
        ["guard", d.id],
      ]);
      expect(d.drafts[0]?.costUsd).toBeCloseTo(d.latestRuns.reduce((n, r) => n + r.costUsd, 0), 6);
    });

    it("is idempotent on the WhatsApp message id: a retry stores nothing and runs no turn", async () => {
      const llm = scriptedLlm();
      const h = open(llm);
      const payload = waPayload(EMILY, "Hi", { id: "wamid.same" });
      expect((await postWebhook(h.app, payload)).body).toEqual({ stored: 1, duplicates: 0 });
      await h.deps.runner.idle();
      expect((await postWebhook(h.app, payload)).body).toEqual({ stored: 0, duplicates: 1 });
      await h.deps.runner.idle();
      const [c] = await list(h);
      expect((await detail(h, c!.id)).messages).toHaveLength(1);
      expect(llm.calls.filter((x) => x.kind === "extract")).toHaveLength(1);
    });

    it("rejects a missing or wrong signature, and payloads that are not WhatsApp messages", async () => {
      const h = open();
      expect((await postWebhook(h.app, waPayload(EMILY, "Hi"), { secret: null })).status).toBe(401);
      expect((await postWebhook(h.app, waPayload(EMILY, "Hi"), { secret: "wrong" })).status).toBe(401);
      expect((await postWebhook(h.app, { hello: "world" })).status).toBe(400);
      expect(await list(h)).toEqual([]);
    });

    it("answers the WhatsApp verify challenge only with the right token", async () => {
      const h = open();
      const ok = await h.app.request("/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=dev-verify-token&hub.challenge=42");
      expect(await ok.text()).toBe("42");
      expect((await h.app.request("/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42")).status).toBe(403);
    });
  });

  describe("one turn per conversation", () => {
    it("coalesces messages that arrive during a turn into one follow-up turn, superseding the older draft", async () => {
      const g = gate();
      const firstExtractStarted = gate();
      const llm = scriptedLlm({
        extract: async (_p, n) => {
          if (n === 1) {
            firstExtractStarted.open();
            await g.opened;
          }
          return { action: "ask", intent: "rent" };
        },
      });
      const h = open(llm);
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      await firstExtractStarted.opened;
      expect((await list(h))[0]?.turnRunning).toBe(true);
      await postWebhook(h.app, waPayload(EMILY, "Looking in JVC"));
      await postWebhook(h.app, waPayload(EMILY, "2 bedrooms please"));
      g.open();
      await h.deps.runner.idle();

      const [c] = await list(h);
      const d = await detail(h, c!.id);
      expect(llm.calls.filter((x) => x.kind === "extract")).toHaveLength(2);
      expect(d.drafts.map((x) => x.status)).toEqual(["superseded", "pending"]);
      // The follow-up turn saw all three messages.
      const second = JSON.stringify(llm.calls.filter((x) => x.kind === "extract")[1]?.params.messages);
      for (const text of ["Hi", "Looking in JVC", "2 bedrooms please"]) expect(second).toContain(text);
      expect(c?.attention).toBe("needs_review");
    });

    it("runs turns for different conversations independently", async () => {
      const llm = scriptedLlm();
      const h = open(llm);
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      await postWebhook(h.app, waPayload("+971551110003", "مرحبا"));
      await h.deps.runner.idle();
      expect(await list(h)).toHaveLength(2);
      expect(llm.calls.filter((x) => x.kind === "extract")).toHaveLength(2);
    });

    it("stores a closed turn as closed, and a draft failure as a handoff with no draft", async () => {
      const llm = scriptedLlm({
        extract: (p) => (JSON.stringify(p.messages).includes("SEO") ? { action: "close", confidence: 0.95 } : { action: "ask", intent: "rent" }),
        draft: () => "not json",
      });
      const h = open(llm);
      await postWebhook(h.app, waPayload("+919811110015", "We offer SEO services"));
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      await h.deps.runner.idle();
      const byPhone = new Map((await list(h)).map((c) => [c.leadPhone, c]));
      expect(byPhone.get("+919811110015")).toMatchObject({ attention: "closed" });
      expect(byPhone.get(EMILY)).toMatchObject({ attention: "handoff", attentionReason: "low_confidence" });
      const d = await detail(h, byPhone.get(EMILY)!.id);
      expect(d.drafts[0]).toMatchObject({ action: "handoff", body: null, status: "pending" });
    });

    it("turns an unexpected error into a visible handoff instead of losing the message", async () => {
      const h = open(scriptedLlm(), {
        runTurn: async () => {
          throw new Error("mcp-inventory is not working");
        },
      });
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      await h.deps.runner.idle();
      const [c] = await list(h);
      // The actual error, not a generic reason: the agent at the console knows what went wrong.
      expect(c).toMatchObject({ attention: "handoff", attentionReason: "mcp-inventory is not working" });
      expect((await detail(h, c!.id)).drafts[0]?.error).toBe("mcp-inventory is not working");
    });

    it("lets only one instance run a conversation (advisory lock)", async () => {
      const g = gate();
      const started = gate();
      const llmA = scriptedLlm({
        extract: async () => {
          started.open();
          await g.opened;
          return { action: "ask", intent: "rent" };
        },
      });
      const a = open(llmA);
      const llmB = scriptedLlm();
      const b = harness(url as string, llmB.client);
      try {
        await postWebhook(a.app, waPayload(EMILY, "Hi"));
        await started.opened;
        const [c] = await list(a);
        b.deps.runner.enqueue(c!.id); // a second API instance sees the same conversation
        await b.deps.runner.idle();
        expect(llmB.calls).toHaveLength(0);
        g.open();
        await a.deps.runner.idle();
        expect((await detail(a, c!.id)).drafts).toHaveLength(1);
      } finally {
        await b.close();
      }
    });
  });

  describe("startup recovery", () => {
    it("re-runs a turn interrupted by a crash between storing the message and finishing the turn", async () => {
      // Instance A stores the message and starts the turn, which hangs (the model call never returns).
      const hang = gate();
      const crashed = harness(url as string, scriptedLlm().client, {
        runTurn: async () => {
          await hang.opened;
          throw new Error("unreachable: the process is gone");
        },
      });
      await postWebhook(crashed.app, waPayload(EMILY, "Hi, 2 bed in JVC up to 120k", { name: "Emily" }));
      // A crash: the process and its database sessions end (which releases its advisory lock).
      await crashed.sql.end({ timeout: 0 });

      // Instance B starts and recovers.
      const llm = scriptedLlm();
      const h = open(llm);
      const recovered = await h.deps.runner.recover();
      expect(recovered).toHaveLength(1);
      await h.deps.runner.idle();
      const d = await detail(h, recovered[0]!);
      expect(d.drafts).toHaveLength(1);
      expect(d.drafts[0]?.status).toBe("pending");
      expect(llm.calls.filter((x) => x.kind === "extract")).toHaveLength(1);
      hang.open();
    });

    it("leaves conversations alone whose latest message already has a draft", async () => {
      const llm = scriptedLlm();
      const h = open(llm);
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      await h.deps.runner.idle();
      expect(await h.deps.runner.recover()).toEqual([]);
    });

    it("finds a message stored without any turn (e.g. the API was stopped right after the webhook)", async () => {
      const h = open();
      const id = await upsertConversation(h.sql, "agency_dune", EMILY, "Emily");
      await insertInbound(h.sql, id, "wamid.orphan", "Hi", new Date().toISOString());
      expect(await h.deps.runner.recover()).toEqual([id]);
      await h.deps.runner.idle();
      expect((await detail(h, id)).drafts).toHaveLength(1);
    });
  });

  describe("events", () => {
    it("emits ids for every step of a turn", async () => {
      const h = open();
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      await h.deps.runner.idle();
      expect(h.events.map((e) => e.type)).toEqual(["message.created", "turn.started", "draft.updated", "profile.updated", "turn.finished", "conversation.updated"]);
      expect(h.events.every((e) => typeof e.conversationId === "string")).toBe(true);
    });

    it("streams them over SSE", async () => {
      const h = open();
      const abort = new AbortController();
      const res = await h.request("/events", { signal: abort.signal });
      expect(res.headers.get("content-type")).toContain("text/event-stream");
      const reader = res.body!.getReader();
      const first = new TextDecoder().decode((await reader.read()).value);
      expect(first).toContain("event: ready");
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      let text = "";
      while (!text.includes("event: turn.finished")) text += new TextDecoder().decode((await reader.read()).value);
      expect(text).toContain("event: message.created");
      abort.abort();
      await reader.cancel();
    });
  });

  describe("read endpoints", () => {
    it("returns 404 for unknown or malformed ids, and every turn's RunLogs", async () => {
      const h = open();
      expect((await h.request("/api/conversations/not-a-uuid")).status).toBe(404);
      expect((await h.request("/api/conversations/00000000-0000-4000-8000-000000000000")).status).toBe(404);
      await postWebhook(h.app, waPayload(EMILY, "Hi"));
      await h.deps.runner.idle();
      const [c] = await list(h);
      const turns = (await json(h, `/api/conversations/${c!.id}/runs`)) as { runs: unknown[] }[];
      expect(turns).toHaveLength(1);
      expect(turns[0]?.runs).toHaveLength(3);
    });
  });
});
