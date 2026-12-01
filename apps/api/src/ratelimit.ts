import type { Context, MiddlewareHandler } from "hono";

/** In-memory sliding window (D23). Enough for one demo instance; a shared store would replace it at scale. */
export type RateLimiter = { hit(key: string, now?: number): { ok: true } | { ok: false; retryAfterMs: number } };

export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    hit(key, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { ok: false, retryAfterMs: windowMs - (now - (recent[0] ?? now)) };
      }
      recent.push(now);
      hits.set(key, recent);
      return { ok: true };
    },
  };
}

/** The client address: the first X-Forwarded-For hop behind a proxy, else the socket, else "local" (tests). */
export function clientIp(c: Context): string {
  const fwd = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  if (fwd) return fwd;
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress ?? "local";
}

export function rateLimit(limiter: RateLimiter, name: string): MiddlewareHandler {
  return async (c, next) => {
    const r = limiter.hit(`${name}:${clientIp(c)}`);
    if (!r.ok) {
      c.header("Retry-After", String(Math.ceil(r.retryAfterMs / 1000)));
      return c.json({ error: "too many requests, slow down" }, 429);
    }
    await next();
  };
}
