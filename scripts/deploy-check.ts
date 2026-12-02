/**
 * pnpm deploy:check [url]: check a deployment from your laptop (docs/DEPLOY.md). Default url:
 * https://leads-copilot-j2xpx9zb.on-forge.com
 *
 *   1. HTTPS certificate (https urls only): valid chain, matches the host, days left
 *   2. GET /healthz: 200 with db, inventory, crm and embedder status
 *   3. The login page: 200 HTML with the console, X-Robots-Tag noindex
 *   4. SSE: log in, open /events, and receive the 20 s keep-alive ping within 30 s. Proves Nginx does not buffer it.
 *
 * Step 4 needs the demo passcode: set DEPLOY_PASSCODE in your shell, or type it when asked (not echoed).
 * Prints pass or fail per check; exits 1 if any check fails.
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { connect } from "node:tls";

const base = new URL(process.argv[2] ?? "https://leads-copilot-j2xpx9zb.on-forge.com");
const PING_WITHIN_MS = 30_000;
type Result = { name: string; ok: boolean | null; detail: string };
const results: Result[] = [];
const report = (r: Result) => {
  results.push(r);
  console.log(`${r.ok === null ? "SKIP" : r.ok ? "PASS" : "FAIL"}  ${r.name}: ${r.detail}`);
};

async function checkCertificate(): Promise<void> {
  if (base.protocol !== "https:") return report({ name: "HTTPS certificate", ok: null, detail: `${base.origin} is not https` });
  const host = base.hostname;
  await new Promise<void>((resolve) => {
    const socket = connect({ host, port: Number(base.port || 443), servername: host, timeout: 10_000 }, () => {
      const cert = socket.getPeerCertificate();
      const days = Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 86_400_000);
      const ok = socket.authorized && days > 7;
      report({ name: "HTTPS certificate", ok, detail: socket.authorized ? `valid for ${host}, issued by ${cert.issuer?.O ?? cert.issuer?.CN ?? "?"}, ${days} days left` : `not trusted: ${socket.authorizationError}` });
      socket.end();
      resolve();
    });
    socket.on("error", (err) => {
      report({ name: "HTTPS certificate", ok: false, detail: err.message });
      resolve();
    });
    socket.on("timeout", () => socket.destroy(new Error("TLS handshake timed out")));
  });
}

async function checkHealth(): Promise<void> {
  try {
    const res = await fetch(new URL("/healthz", base), { signal: AbortSignal.timeout(15_000) });
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
      const hint = res.status === 502 ? "the daemon is down (Nginx cannot reach 127.0.0.1:4000)" : "the API is not answering here: is it deployed, and does Nginx proxy to it?";
      return report({ name: "GET /healthz", ok: false, detail: `HTTP ${res.status}, not the API's JSON: ${hint}` });
    }
    const body = (await res.json()) as Record<string, unknown>;
    const proc = body["process"] as { rssMb?: number; heapUsedMb?: number; uptimeS?: number } | undefined;
    const deps = Object.entries(body)
      .filter(([k]) => k !== "ok" && k !== "process")
      .map(([k, v]) => {
        const d = v as { ok: boolean; detail: string };
        return `${k} ${d.ok ? "ok" : "DOWN"} (${d.detail})`;
      })
      .join("; ");
    const memory = proc ? `; process RSS ${proc.rssMb} MB, heap ${proc.heapUsedMb} MB, up ${proc.uptimeS} s` : "";
    report({ name: "GET /healthz", ok: res.status === 200, detail: `HTTP ${res.status}. ${deps}${memory}` });
  } catch (err) {
    report({ name: "GET /healthz", ok: false, detail: err instanceof Error ? err.message : String(err) });
  }
}

async function checkLoginPage(): Promise<void> {
  try {
    const res = await fetch(new URL("/login", base), { signal: AbortSignal.timeout(15_000) });
    const html = await res.text();
    const robots = res.headers.get("x-robots-tag") ?? "";
    const problems = [
      res.status !== 200 && `HTTP ${res.status}`,
      !html.includes('id="root"') && "no console app in the page",
      !robots.includes("noindex") && "no X-Robots-Tag noindex",
    ].filter(Boolean);
    report({ name: "Login page", ok: problems.length === 0, detail: problems.length ? problems.join(", ") : `HTTP 200, console served, X-Robots-Tag: ${robots}` });
  } catch (err) {
    report({ name: "Login page", ok: false, detail: err instanceof Error ? err.message : String(err) });
  }
}

/** Read a passcode without echoing it. */
async function askPasscode(): Promise<string | null> {
  if (process.env["DEPLOY_PASSCODE"]) return process.env["DEPLOY_PASSCODE"];
  if (!process.stdin.isTTY) return null;
  let muted = false;
  const out = new Writable({ write: (chunk, _enc, cb) => (muted ? cb() : process.stdout.write(chunk, cb)) });
  const rl = createInterface({ input: process.stdin, output: out, terminal: true });
  const answer = new Promise<string>((resolve) => rl.question("Demo passcode (for the SSE check, not shown): ", resolve));
  muted = true;
  const value = await answer;
  rl.close();
  process.stdout.write("\n");
  return value.trim() || null;
}

async function checkSse(): Promise<void> {
  const name = "SSE /events (ping within 30 s)";
  const passcode = await askPasscode();
  if (!passcode) return report({ name, ok: null, detail: "no passcode: set DEPLOY_PASSCODE or run in a terminal" });
  const login = await fetch(new URL("/api/auth/login", base), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode }) });
  if (login.status !== 200) return report({ name, ok: false, detail: `login failed with HTTP ${login.status}${login.status === 429 ? " (rate limited, wait a minute)" : ""}` });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PING_WITHIN_MS);
  const started = Date.now();
  let readyAt: number | null = null;
  try {
    const res = await fetch(new URL("/events", base), { headers: { cookie, accept: "text/event-stream" }, signal: ctrl.signal });
    const type = res.headers.get("content-type") ?? "";
    if (res.status !== 200 || !type.includes("text/event-stream")) return report({ name, ok: false, detail: `HTTP ${res.status}, content-type ${type || "none"}` });
    const decoder = new TextDecoder();
    let text = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      text += decoder.decode(chunk, { stream: true });
      if (readyAt === null && text.includes("event: ready")) readyAt = Date.now() - started;
      if (text.includes(": ping")) {
        const pingAt = Date.now() - started;
        return report({ name, ok: true, detail: `"ready" after ${readyAt ?? "?"} ms, ping after ${(pingAt / 1000).toFixed(1)} s: nothing buffers the stream` });
      }
    }
    report({ name, ok: false, detail: "the stream closed before a ping arrived" });
  } catch (err) {
    const buffered = readyAt === null ? ' and not even the "ready" event arrived: a proxy is buffering (check proxy_buffering off on /events)' : "";
    report({ name, ok: false, detail: ctrl.signal.aborted ? `no ping within ${PING_WITHIN_MS / 1000} s${buffered}` : err instanceof Error ? err.message : String(err) });
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}

console.log(`Checking ${base.origin}\n`);
await checkCertificate();
await checkHealth();
await checkLoginPage();
await checkSse();
const failed = results.filter((r) => r.ok === false).length;
console.log(`\n${failed === 0 ? "All checks passed" : `${failed} check(s) failed`}${results.some((r) => r.ok === null) ? " (some skipped)" : ""}.`);
process.exit(failed === 0 ? 0 : 1);
