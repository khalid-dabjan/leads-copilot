import type { CrmTools } from "@lead-copilot/agent";
import { Hono, type Context } from "hono";
import { hasSession, requireSession } from "./auth.js";
import type { ApiConfig } from "./config.js";
import type { Db } from "./db.js";
import type { EventBus } from "./events.js";
import { createRateLimiter, rateLimit, type RateLimiter } from "./ratelimit.js";
import { authRoutes } from "./routes/auth.js";
import { conversationRoutes, summaryRoutes } from "./routes/conversations.js";
import { draftRoutes } from "./routes/drafts.js";
import { eventRoutes } from "./routes/events.js";
import { webhookRoutes } from "./routes/webhook.js";
import type { TurnRunner } from "./turns/runner.js";

export type AppDeps = {
  config: ApiConfig;
  sql: Db;
  bus: EventBus;
  runner: TurnRunner;
  /** mcp-crm, for sync on approval and the CRM tab. Null when not configured. */
  crm?: CrmTools | null;
  /** Inventory building names, for guardrail warnings on edited replies. */
  listBuildings?: () => Promise<string[]>;
  /** A logged-in console session may post to the webhook (the lead simulator). */
  isConsoleSession?: (c: Context) => boolean;
  /** Present in demo mode only: replace the conversations with the recorded demo (D25). */
  resetDemo?: () => Promise<{ conversations: number; crmSynced: number; crmFailed: string[] }>;
  /** Overridable for tests. */
  limits?: { login?: RateLimiter; webhook?: RateLimiter };
};

/** Login: 5 attempts per minute per IP. Webhook (and the simulator): 20 messages per minute per IP (D23). */
export const LOGIN_LIMIT = { limit: 5, windowMs: 60_000 };
export const WEBHOOK_LIMIT = { limit: 20, windowMs: 60_000 };

/** HTTP only: parsing, auth and routing. Turns, persistence, decisions and views live in their own modules. */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const secret = deps.config.sessionSecret;
  const login = deps.limits?.login ?? createRateLimiter(LOGIN_LIMIT.limit, LOGIN_LIMIT.windowMs);
  const webhook = deps.limits?.webhook ?? createRateLimiter(WEBHOOK_LIMIT.limit, WEBHOOK_LIMIT.windowMs);
  const withSession: AppDeps = { ...deps, isConsoleSession: deps.isConsoleSession ?? ((c) => hasSession(c, secret)) };

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/api/auth", authRoutes(withSession, login));
  // The webhook authenticates itself (signature, or a console session for the simulator).
  app.use("/webhooks/*", rateLimit(webhook, "webhook"));
  app.route("/webhooks", webhookRoutes(withSession));
  // Everything else needs a console session.
  app.use("/api/conversations/*", requireSession(secret));
  app.use("/api/drafts/*", requireSession(secret));
  app.use("/api/runs/*", requireSession(secret));
  app.use("/api/demo/*", requireSession(secret));
  app.post("/api/demo/reset", async (c) => {
    if (!deps.resetDemo) return c.json({ error: "not in demo mode" }, 404);
    await deps.runner.idle();
    const result = await deps.resetDemo();
    return c.json(result);
  });
  app.use("/events", requireSession(secret));
  app.route("/api/conversations", conversationRoutes(withSession));
  app.route("/api/drafts", draftRoutes(withSession));
  app.route("/api/runs", summaryRoutes(withSession));
  app.route("/events", eventRoutes(withSession));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });
  return app;
}
