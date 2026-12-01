import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { DecisionError, approve, check, edit, reject } from "../decisions.js";

const UUID = z.string().uuid();

export function draftRoutes(deps: AppDeps) {
  const r = new Hono();
  const d = () => ({ sql: deps.sql, bus: deps.bus, crm: deps.crm ?? null, listBuildings: deps.listBuildings ?? (async () => []) });

  const handle = async <T>(fn: () => Promise<T>) => {
    try {
      return { ok: true as const, value: await fn() };
    } catch (err) {
      if (err instanceof DecisionError) return { ok: false as const, status: err.status, error: err.message };
      throw err;
    }
  };

  r.post("/:id/approve", async (c) => {
    const id = UUID.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "draft not found" }, 404);
    const res = await handle(() => approve(d(), id.data));
    return res.ok ? c.json(res.value) : c.json({ error: res.error }, res.status);
  });

  r.post("/:id/edit", async (c) => {
    const id = UUID.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "draft not found" }, 404);
    const body = z.object({ body: z.string() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "expected { body: string }" }, 422);
    const res = await handle(() => edit(d(), id.data, body.data.body));
    return res.ok ? c.json(res.value) : c.json({ error: res.error }, res.status);
  });

  r.post("/:id/check", async (c) => {
    const id = UUID.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "draft not found" }, 404);
    const body = z.object({ body: z.string().max(4000) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "expected { body: string }" }, 422);
    const res = await handle(() => check(d(), id.data, body.data.body));
    return res.ok ? c.json(res.value) : c.json({ error: res.error }, res.status);
  });

  r.post("/:id/reject", async (c) => {
    const id = UUID.safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "draft not found" }, 404);
    const body = z.object({ reason: z.string().max(500).optional() }).safeParse((await c.req.json().catch(() => ({}))) ?? {});
    const res = await handle(() => reject(d(), id.data, body.success ? (body.data.reason ?? null) : null));
    return res.ok ? c.json(res.value) : c.json({ error: res.error }, res.status);
  });

  return r;
}
