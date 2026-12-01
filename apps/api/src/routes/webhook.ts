import { createHmac, timingSafeEqual } from "node:crypto";
import { WhatsAppInbound, extractInboundTexts } from "@lead-copilot/shared";
import { Hono } from "hono";
import type { AppDeps } from "../app.js";
import { upsertConversation } from "../repo/conversations.js";
import { insertInbound } from "../repo/messages.js";

/** X-Hub-Signature-256 as WhatsApp sends it: "sha256=" + hex HMAC of the raw body. */
export function signWebhook(secret: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

function validSignature(secret: string, rawBody: string, header: string | undefined): boolean {
  if (!header) return false;
  const expected = Buffer.from(signWebhook(secret, rawBody));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * The WhatsApp Cloud API webhook shape (D7). Idempotent on the WhatsApp message id: a retry stores
 * nothing and starts no turn. Replies 200 as soon as messages are stored; turns run in the background.
 */
export function webhookRoutes(deps: AppDeps) {
  const r = new Hono();

  // Subscription check WhatsApp performs when the webhook is configured.
  r.get("/whatsapp", (c) => {
    const q = c.req.query();
    if (q["hub.mode"] === "subscribe" && q["hub.verify_token"] === deps.config.whatsappVerifyToken) return c.text(q["hub.challenge"] ?? "");
    return c.text("forbidden", 403);
  });

  r.post("/whatsapp", async (c) => {
    const raw = await c.req.text();
    const signed = validSignature(deps.config.whatsappAppSecret, raw, c.req.header("x-hub-signature-256"));
    const session = deps.isConsoleSession?.(c) ?? false;
    if (!signed && !session) return c.json({ error: "invalid signature" }, 401);

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return c.json({ error: "body is not JSON" }, 400);
    }
    const payload = WhatsAppInbound.safeParse(json);
    if (!payload.success) return c.json({ error: "not a WhatsApp messages payload", issues: payload.error.issues.slice(0, 5) }, 400);

    let stored = 0;
    let duplicates = 0;
    for (const m of extractInboundTexts(payload.data)) {
      const conversationId = await upsertConversation(deps.sql, deps.config.agencyId, m.fromE164, m.name);
      const messageId = await insertInbound(deps.sql, conversationId, m.waMessageId, m.body, m.at);
      if (!messageId) {
        duplicates++;
        continue;
      }
      stored++;
      deps.bus.emit({ type: "message.created", conversationId, messageId });
      deps.runner.enqueue(conversationId);
    }
    return c.json({ stored, duplicates });
  });

  return r;
}
