import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { createApp, type AppDeps, type HealthReport } from "./app.js";
import { startSession } from "./auth.js";
import { loadApiConfig, productionProblems } from "./config.js";
import { createEventBus } from "./events.js";
import { clientIp, isHttps } from "./proxy.js";
import { eventRoutes } from "./routes/events.js";

/** Deployment hardening (D30), without a database: health, headers, proxy trust, production config. */

const config = loadApiConfig({ DATABASE_URL: "postgres://unused", DEMO_PASSCODE: "a-real-passcode-123", SESSION_SECRET: "s".repeat(40) });
const ok = (detail: string) => ({ ok: true, required: true, detail });
const report = (over: Partial<HealthReport> = {}): HealthReport => ({
  db: ok("reachable"),
  inventory: ok("15 communities"),
  crm: ok("mock CRM in this process"),
  embedder: { ok: false, required: false, detail: "off: no key" },
  ...over,
});
const appWith = (health: () => Promise<HealthReport>) => createApp({ config, health, bus: createEventBus() } as unknown as AppDeps);
const socket = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } });

describe("GET /healthz", () => {
  it("is 200 when every required dependency is up, even with the optional embedder off", async () => {
    const res = await appWith(async () => report()).request("/healthz");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, db: { ok: true }, embedder: { ok: false, required: false } });
    expect(body["process"]).toMatchObject({ rssMb: expect.any(Number), heapUsedMb: expect.any(Number) });
  });

  it("is 503 naming the dependency that is down, and never leaks secrets", async () => {
    const res = await appWith(async () => report({ crm: { ok: false, required: true, detail: "mcp-crm did not answer within 3 s" } })).request("/healthz");
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ ok: false, crm: { ok: false, detail: "mcp-crm did not answer within 3 s" } });
    expect(text).not.toContain(config.demoPasscode);
    expect(text).not.toContain(config.sessionSecret);
  });
});

describe("headers", () => {
  it("sends X-Robots-Tag: noindex on every response, 404s included", async () => {
    const app = appWith(async () => report());
    for (const path of ["/healthz", "/api/health", "/nope"]) expect((await app.request(path)).headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("SSE tells Nginx not to buffer", async () => {
    const res = await eventRoutes({ bus: createEventBus() } as unknown as AppDeps).request("/");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    await res.body?.cancel();
  });
});

describe("proxy trust", () => {
  const app = new Hono().get("/", (c) => c.json({ ip: clientIp(c), https: isHttps(c) }));
  const call = async (remote: string) => {
    const res = await app.request("/", { headers: { "x-forwarded-for": "198.51.100.7, 10.0.0.1", "x-forwarded-proto": "https" } }, socket(remote));
    return res.json() as Promise<unknown>;
  };

  it("trusts X-Forwarded-For and X-Forwarded-Proto from Nginx on 127.0.0.1", async () => {
    expect(await call("127.0.0.1")).toEqual({ ip: "198.51.100.7", https: true });
    expect(await call("::ffff:127.0.0.1")).toEqual({ ip: "198.51.100.7", https: true });
  });

  it("ignores them from anyone else", async () => {
    expect(await call("203.0.113.5")).toEqual({ ip: "203.0.113.5", https: false });
  });
});

describe("production config", () => {
  it("refuses development defaults and short secrets in production only", () => {
    const prod = (env: Record<string, string>) => productionProblems(loadApiConfig({ DATABASE_URL: "postgres://x", NODE_ENV: "production", ...env }));
    expect(prod({}).join(" ")).toMatch(/SESSION_SECRET is a development default.*DEMO_PASSCODE.*WHATSAPP_APP_SECRET/);
    expect(prod({ SESSION_SECRET: "short", DEMO_PASSCODE: "a-real-passcode", WHATSAPP_APP_SECRET: "w".repeat(32) })).toEqual(["SESSION_SECRET is too short (at least 32 characters)"]);
    expect(prod({ SESSION_SECRET: "s".repeat(64), DEMO_PASSCODE: "a-real-passcode", WHATSAPP_APP_SECRET: "w".repeat(32) })).toEqual([]);
    expect(productionProblems(loadApiConfig({ DATABASE_URL: "postgres://x" }))).toEqual([]);
  });

  it("checks DEMO_PASSCODE_2 only when it is set", () => {
    const ok = { SESSION_SECRET: "s".repeat(64), DEMO_PASSCODE: "a-real-passcode", WHATSAPP_APP_SECRET: "w".repeat(32) };
    const prod = (env: Record<string, string>) => productionProblems(loadApiConfig({ DATABASE_URL: "postgres://x", NODE_ENV: "production", ...ok, ...env }));
    expect(prod({})).toEqual([]);
    expect(prod({ DEMO_PASSCODE_2: "  " })).toEqual([]);
    expect(prod({ DEMO_PASSCODE_2: "short" })).toEqual(["DEMO_PASSCODE_2 is too short (at least 8 characters)"]);
    expect(prod({ DEMO_PASSCODE_2: "change-me" })).toEqual(["DEMO_PASSCODE_2 is a development default; set a real value in the site's .env"]);
    expect(loadApiConfig({ DATABASE_URL: "postgres://x", DEMO_PASSCODE_2: " second-pass " }).demoPasscode2).toBe("second-pass");
  });

  it("listens on 127.0.0.1 by default", () => {
    expect(loadApiConfig({ DATABASE_URL: "postgres://x" })).toMatchObject({ host: "127.0.0.1", port: 4000, production: false });
  });

  it("the session cookie is Secure in production even when the hop to the API is plain HTTP", async () => {
    const app = new Hono().get("/", (c) => {
      startSession(c, "s".repeat(40), true);
      return c.text("ok");
    });
    const cookie = (await app.request("http://127.0.0.1:4000/")).headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
  });
});
