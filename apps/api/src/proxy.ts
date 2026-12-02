import type { Context } from "hono";

/**
 * Forwarded headers are trusted only from a proxy on the same host (Nginx on 127.0.0.1), never from a
 * client that reaches the API directly (D30). In-process requests in tests have no socket and are trusted.
 */
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function remoteAddress(c: Context): string | null {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? null;
}

export function fromTrustedProxy(c: Context): boolean {
  const addr = remoteAddress(c);
  return addr === null || LOOPBACK.has(addr);
}

/** The client address: the first X-Forwarded-For hop from a trusted proxy, else the socket, else "local" (tests). */
export function clientIp(c: Context): string {
  const fwd = fromTrustedProxy(c) ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
  return fwd || remoteAddress(c) || "local";
}

/** The original request was HTTPS: X-Forwarded-Proto from a trusted proxy, or the URL itself. */
export function isHttps(c: Context): boolean {
  if (fromTrustedProxy(c) && c.req.header("x-forwarded-proto") === "https") return true;
  return new URL(c.req.url).protocol === "https:";
}
