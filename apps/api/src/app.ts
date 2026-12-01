import { Hono, type Context } from "hono";
import type { ApiConfig } from "./config.js";
import type { Db } from "./db.js";
import type { EventBus } from "./events.js";
import { conversationRoutes } from "./routes/conversations.js";
import { eventRoutes } from "./routes/events.js";
import { webhookRoutes } from "./routes/webhook.js";
import type { TurnRunner } from "./turns/runner.js";

export type AppDeps = {
  config: ApiConfig;
  sql: Db;
  bus: EventBus;
  runner: TurnRunner;
  /** A logged-in console session may post to the webhook (the lead simulator). Added in step 3. */
  isConsoleSession?: (c: Context) => boolean;
};

/** HTTP only: parsing, auth and routing. Turns, persistence and views live in their own modules. */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/webhooks", webhookRoutes(deps));
  app.route("/api/conversations", conversationRoutes(deps));
  app.route("/events", eventRoutes(deps));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });
  return app;
}
