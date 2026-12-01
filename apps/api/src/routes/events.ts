import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AppDeps } from "../app.js";
import type { ApiEvent } from "../events.js";

/** Server-Sent Events: ids only, the console refetches. A comment line every 15 s keeps proxies from closing it. */
export function eventRoutes(deps: AppDeps) {
  const r = new Hono();
  r.get("/", (c) =>
    streamSSE(c, async (stream) => {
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
        await Promise.race([new Promise<void>((res) => (wake = res)), stream.sleep(15_000)]);
        wake = null;
        if (queue.length === 0 && !stream.aborted) await stream.write(": ping\n\n");
      }
      unsubscribe();
    }),
  );
  return r;
}
