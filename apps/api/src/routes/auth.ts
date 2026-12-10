import { Hono } from "hono";
import type { AppDeps } from "../app.js";
import { anyPasscodeMatches, endSession, hasSession, startSession } from "../auth.js";
import { rateLimit, type RateLimiter } from "../ratelimit.js";

export function authRoutes(deps: AppDeps, loginLimiter: RateLimiter) {
  const r = new Hono();
  r.post("/login", rateLimit(loginLimiter, "login"), async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { passcode?: unknown };
    if (!anyPasscodeMatches([deps.config.demoPasscode, deps.config.demoPasscode2], body.passcode)) return c.json({ error: "wrong passcode" }, 401);
    startSession(c, deps.config.sessionSecret, deps.config.production);
    return c.json({ ok: true });
  });
  r.post("/logout", (c) => {
    endSession(c);
    return c.json({ ok: true });
  });
  r.get("/me", (c) => (hasSession(c, deps.config.sessionSecret) ? c.json({ ok: true, demoMode: !!deps.resetDemo }) : c.json({ error: "sign in first" }, 401)));
  return r;
}
