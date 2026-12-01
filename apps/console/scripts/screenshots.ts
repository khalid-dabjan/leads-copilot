/**
 * pnpm screenshots <step> — PNG screenshots (1440x900) of every console screen, saved to
 * docs/screenshots/<step>/<screen>.png. Starts a Vite dev server and drives headless Chrome with a
 * throwaway profile, so it never touches your own browser.
 *
 *   pnpm --filter @lead-copilot/console screenshots m3-step1
 */
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createServer } from "vite";

const run = promisify(execFile);
const step = process.argv[2] ?? "m3-step1";
const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = fileURLToPath(new URL(`../../../docs/screenshots/${step}/`, import.meta.url));
const CHROME = process.env["CHROME_PATH"] ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** Mock conversation ids (src/mock/fixture.ts). */
const C = {
  emily: "11111111-1111-4111-8111-111111111111",
  mohammed: "22222222-2222-4222-8222-222222222222",
  sophie: "33333333-3333-4333-8333-333333333333",
  lina: "44444444-4444-4444-8444-444444444444",
  dmitri: "55555555-5555-4555-8555-555555555555",
  rahul: "66666666-6666-4666-8666-666666666666",
  spam: "77777777-7777-4777-8777-777777777777",
};

const SHOTS: [name: string, path: string][] = [
  ["workspace-review", `/?c=${C.emily}&flash=hold`],
  ["workspace-listings", `/?c=${C.emily}&tab=listings`],
  ["workspace-edit-warning", `/?c=${C.emily}&edit=demo`],
  ["workspace-run", `/?c=${C.emily}&tab=run`],
  ["workspace-multi-turn", `/?c=${C.lina}&flash=hold`],
  ["workspace-handoff", `/?c=${C.sophie}&flash=hold`],
  ["workspace-arabic", `/?c=${C.mohammed}`],
  ["workspace-arabic-crm", `/?c=${C.mohammed}&tab=crm`],
  ["workspace-edited-diff", `/?c=${C.dmitri}`],
  ["workspace-crm-failed", `/?c=${C.rahul}&tab=crm`],
  ["workspace-closed", `/?c=${C.spam}`],
  ["workspace-phone-collapsed", `/?c=${C.emily}&phone=0&flash=hold`],
  ["runs", "/runs"],
  ["login", "/login"],
];

// The screens are shot from the static mock (fixed data, fixed clock); a live run is checked by hand in Chrome.
process.env["VITE_DATA"] ??= "mock";
mkdirSync(outDir, { recursive: true });
const server = await createServer({ root, configFile: join(root, "vite.config.ts"), server: { port: 5199, strictPort: true }, logLevel: "error" });
await server.listen();
const profile = mkdtempSync(join(tmpdir(), "lc-shots-"));
try {
  for (const [name, path] of SHOTS) {
    const file = join(outDir, `${name}.png`);
    await run(CHROME, [
      "--headless=new",
      `--user-data-dir=${profile}`,
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "--window-size=1440,900",
      "--virtual-time-budget=6000",
      "--run-all-compositor-stages-before-draw",
      `--screenshot=${file}`,
      `http://localhost:5199${path}`,
    ]);
    console.log(`${name.padEnd(28)} ${(statSync(file).size / 1024).toFixed(0)} kB`);
  }
} finally {
  await server.close();
  rmSync(profile, { recursive: true, force: true });
}
console.log(`Saved ${SHOTS.length} screenshots to docs/screenshots/${step}/`);
