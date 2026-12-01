import { CrmView } from "@lead-copilot/shared";
import { Hono } from "hono";
import type { AppDeps } from "../app.js";
import { syncCrm } from "../crm-sync.js";
import { getConversation } from "../repo/conversations.js";
import { runsSummary } from "../summary.js";
import { listDrafts } from "../repo/drafts.js";
import { runsForRun } from "../repo/runs.js";
import { conversationDetail, conversationList } from "../view.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function conversationRoutes(deps: AppDeps) {
  const r = new Hono();
  const running = (id: string) => deps.runner.isRunning(id);

  r.get("/", async (c) => c.json(await conversationList(deps.sql, deps.config.agencyId, running)));

  r.get("/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not found" }, 404);
    const detail = await conversationDetail(deps.sql, id, running);
    return detail ? c.json(detail) : c.json({ error: "not found" }, 404);
  });

  /** Every turn's RunLogs, newest turn first. */
  r.get("/:id/runs", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not found" }, 404);
    const drafts = await listDrafts(deps.sql, id);
    const turns = await Promise.all(drafts.map(async ({ draft }) => ({ draftId: draft.id, runId: draft.runId, createdAt: draft.createdAt, runs: await runsForRun(deps.sql, draft.runId) })));
    return c.json(turns.reverse());
  });

  /** The CRM record as Lead Copilot reads it (normalized, raw records inside) and the notes it wrote. */
  r.get("/:id/crm", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not found" }, 404);
    const conv = await getConversation(deps.sql, id);
    if (!conv) return c.json({ error: "not found" }, 404);
    if (!deps.crm) return c.json({ error: "CRM is not configured" }, 503);
    try {
      const contact = await deps.crm.findContact(conv.leadPhone);
      const notes = contact ? (await deps.crm.listNotes(contact.externalId)).filter((n) => n.text.includes("[lead-copilot:")) : [];
      return c.json(CrmView.parse({ contact, notes }));
    } catch (err) {
      return c.json({ error: `CRM is not reachable: ${err instanceof Error ? err.message : String(err)}` }, 502);
    }
  });

  /** Retry a failed sync, or sync again by hand. */
  r.post("/:id/crm/sync", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "not found" }, 404);
    const result = await syncCrm({ sql: deps.sql, bus: deps.bus, crm: deps.crm ?? null }, id);
    return c.json(result, result.ok ? 200 : 502);
  });

  return r;
}

export function summaryRoutes(deps: AppDeps) {
  const r = new Hono();
  r.get("/summary", async (c) => {
    const hours = Math.min(24 * 30, Math.max(1, Number(c.req.query("hours") ?? 24) || 24));
    return c.json(await runsSummary(deps.sql, deps.config.agencyId, hours));
  });
  return r;
}
