/**
 * pnpm --filter @lead-copilot/api build: bundle the API and the deploy seed script into plain JS for
 * production (D30). Every workspace package (shared, agent, mcp-inventory, mcp-crm, mock-crm) and every
 * npm dependency is compiled into the bundle, so production runs `node apps/api/dist/main.js` with no
 * tsx and no TypeScript at runtime. Data files (db/, data/, apps/console/dist) are read from the
 * repository at runtime, found by searching upward for pnpm-workspace.yaml.
 */
import { build } from "esbuild";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
rmSync(here("dist"), { recursive: true, force: true });

const started = Date.now();
const result = await build({
  entryPoints: { main: here("src/main.ts"), "deploy-seed": here("scripts/deploy-seed.ts") },
  outdir: here("dist"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  // Some npm dependencies are CommonJS and call require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __lcCreateRequire } from 'node:module'; const require = __lcCreateRequire(import.meta.url);" },
  logLevel: "warning",
  metafile: true,
});
const bytes = Object.entries(result.metafile.outputs).filter(([file]) => file.endsWith(".js")).reduce((n, [, o]) => n + o.bytes, 0);
console.log(`Built apps/api/dist (main.js, deploy-seed.js; ${(bytes / 1e6).toFixed(1)} MB) in ${Date.now() - started} ms`);
