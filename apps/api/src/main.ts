/**
 * The Lead Copilot API. Development: pnpm --filter @lead-copilot/api dev (tsx). Production: pnpm build,
 * then node apps/api/dist/main.js (D30).
 * Serves /api, /events, /webhooks and /healthz, plus the built console (apps/console/dist) when it
 * exists: one origin, no CORS (D24). Loads the repository's .env (the Forge site folder); variables
 * already in the environment win.
 */
import { existsSync, readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.js";
import { loadApiConfig, productionProblems } from "./config.js";
import { StartupError, createProductionDeps, type ProductionDeps } from "./deps.js";
import { loadDotEnv, repoPath } from "./paths.js";

loadDotEnv();

const fail = (message: string): never => {
  console.error(`Cannot start the API: ${message}`);
  process.exit(1);
};

let config: ReturnType<typeof loadApiConfig>;
try {
  config = loadApiConfig();
} catch (err) {
  fail(`invalid environment: ${err instanceof Error ? err.message : String(err)}`);
}
const problems = productionProblems(config!);
if (problems.length > 0) fail(problems.join("; "));

let started: ProductionDeps;
try {
  started = await createProductionDeps(config!);
} catch (err) {
  if (err instanceof StartupError) fail(err.message);
  throw err;
}
const { deps, afterStart, close } = started!;
const app = createApp(deps);

const consoleDist = repoPath("apps/console/dist");
if (existsSync(consoleDist)) {
  app.use("/*", serveStatic({ root: consoleDist }));
  const index = readFileSync(`${consoleDist}/index.html`, "utf8");
  app.get("*", (c) => c.html(index)); // client-side routes
}

const server = serve({ fetch: app.fetch, port: config!.port, hostname: config!.host }, (info) => {
  const mode = [config!.production ? "production" : "development", config!.demoMode ? "demo mode (single process)" : null].filter(Boolean).join(", ");
  console.log(`API on http://${info.address}:${info.port}, ${mode}${existsSync(consoleDist) ? ", serving the built console" : ""}`);
});
server.once("error", (err) => fail(`cannot listen on ${config!.host}:${config!.port} (${err.message})`));

// Demo mode: the in-memory mock CRM starts empty, so approved conversations are synced into it again (D30).
await afterStart().catch((err: unknown) => console.error("CRM re-sync failed:", err));

// Startup recovery: turns interrupted by a crash or restart run again (D22).
const recovered = await deps.runner.recover();
if (recovered.length > 0) console.log(`Recovering ${recovered.length} unfinished turn(s)`);

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  console.log("Shutting down: waiting for running turns");
  server.close();
  await close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
