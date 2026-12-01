/**
 * pnpm screenshots:live <step> — PNG screenshots (1440x900) of the running console with the seeded demo
 * (pnpm dev, then pnpm demo:load or "Reset demo"), saved to docs/screenshots/<step>/. Logs in with
 * DEMO_PASSCODE from .env and drives headless Chrome over the DevTools protocol with a throwaway profile.
 *
 *   CONSOLE_URL=http://localhost:5173 pnpm screenshots:live m3-step5
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));
const step = process.argv[2] ?? "live";
const base = process.env["CONSOLE_URL"] ?? "http://localhost:5173";
const outDir = root(`docs/screenshots/${step}/`);
const CHROME = process.env["CHROME_PATH"] ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = 9333;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 1. A session, and the demo conversations by lead.
const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env["DEMO_PASSCODE"] ?? "change-me" }) });
if (!login.ok) throw new Error(`login failed (${login.status}): is the console running at ${base}?`);
const token = (login.headers.get("set-cookie") ?? "").split(";")[0]!.split("=").slice(1).join("=");
const list = (await (await fetch(`${base}/api/conversations`, { headers: { cookie: `lc_session=${token}` } })).json()) as { id: string; leadName: string | null; leadPhone: string }[];
const by = (name: string | null, phone?: string) => {
  const c = list.find((x) => (phone ? x.leadPhone === phone : x.leadName === name));
  if (!c) throw new Error(`no conversation for ${name ?? phone}: load the demo first (pnpm demo:load)`);
  return c.id;
};
const C = { emily: by("Emily"), lina: by("Lina"), sophie: by("Sophie"), mohammed: by("محمد"), dmitri: by("Dmitri"), rahul: by("Rahul"), spam: by(null, "+919811110015") };

const SHOTS: [name: string, path: string, session: boolean][] = [
  ["workspace-review", `/?c=${C.emily}&flash=hold`, true],
  ["workspace-listings", `/?c=${C.emily}&tab=listings`, true],
  ["workspace-run", `/?c=${C.emily}&tab=run`, true],
  ["workspace-multi-turn", `/?c=${C.lina}&flash=hold`, true],
  ["workspace-crm", `/?c=${C.lina}&tab=crm`, true],
  ["workspace-handoff", `/?c=${C.sophie}`, true],
  ["workspace-arabic", `/?c=${C.mohammed}`, true],
  ["workspace-arabic-crm", `/?c=${C.mohammed}&tab=crm`, true],
  ["workspace-edited-diff", `/?c=${C.dmitri}`, true],
  ["workspace-hinglish", `/?c=${C.rahul}`, true],
  ["workspace-closed", `/?c=${C.spam}`, true],
  ["workspace-new-lead", `/?c=new`, true],
  ["runs", "/runs", true],
  ["login", "/login", false],
];

// 2. Headless Chrome with a throwaway profile, driven over CDP.
const profile = mkdtempSync(join(tmpdir(), "lc-live-shots-"));
const chrome = spawn(CHROME, ["--headless=new", `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, "--hide-scrollbars", "--window-size=1440,900", "about:blank"], { stdio: "ignore" });
try {
  let wsUrl: string | null = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    await wait(200);
    const targets = (await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => [])) as { type: string; webSocketDebuggerUrl: string }[];
    wsUrl = targets.find((t) => t.type === "page")?.webSocketDebuggerUrl ?? null;
  }
  if (!wsUrl) throw new Error("Chrome did not start");
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const pending = new Map<number, (v: Record<string, unknown>) => void>();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(String(m.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string } };
    if (msg.id && pending.has(msg.id)) {
      if (msg.error) throw new Error(msg.error.message);
      pending.get(msg.id)!(msg.result ?? {});
      pending.delete(msg.id);
    }
  });
  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      pending.set(++id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  mkdirSync(outDir, { recursive: true });
  for (const [name, path, session] of SHOTS) {
    await send("Network.clearBrowserCookies");
    if (session) await send("Network.setCookie", { name: "lc_session", value: token, url: base, httpOnly: true });
    await send("Page.navigate", { url: `${base}${path}` });
    await wait(2500); // data, fonts, the SSE "ready" refetch
    const shot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, `${name}.png`), Buffer.from(String(shot["data"]), "base64"));
    console.log(name);
  }
  ws.close();
} finally {
  chrome.kill();
  await wait(300);
  rmSync(profile, { recursive: true, force: true });
}
console.log(`Saved ${SHOTS.length} screenshots to docs/screenshots/${step}/`);
