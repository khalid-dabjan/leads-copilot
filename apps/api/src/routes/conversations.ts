import { Hono } from "hono";
import type { AppDeps } from "../app.js";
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

  return r;
}
