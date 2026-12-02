import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AppDeps } from "../app.js";
import type { ApiEvent } from "../events.js";

/** A comment line this often keeps proxies from closing an idle stream, and lets deploy:check prove nothing buffers it. */
export const SSE_PING_MS = 20_000;

/**
 * Server-Sent Events: ids only, the console refetches. X-Accel-Buffering: no tells Nginx not to buffer
 * this response even if the site config forgets proxy_buffering off (D30).
 */
export function eventRoutes(deps: AppDeps) {
  const r = new Hono();
  r.get("/", (c) => {
    c.header("X-Accel-Buffering", "no");
    c.header("Cache-Control", "no-cache, no-transform");
    return streamSSE(c, async (stream) => {
      const queue: ApiEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = deps.bus.subscribe((e) => {
        queue.push(e);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });
      await stream.writeSSE({ event: "ready", data: "{}" });
      while (!stream.aborted) {
        while (queue.length > 0) {
          const e = queue.shift() as ApiEvent;
          await stream.writeSSE({ event: e.type, data: JSON.stringify(e) });
        }
        await Promise.race([new Promise<void>((res) => (wake = res)), stream.sleep(SSE_PING_MS)]);
        wake = null;
        if (queue.length === 0 && !stream.aborted) await stream.write(": ping\n\n");
      }
      unsubscribe();
    });
  });
  return r;
}
