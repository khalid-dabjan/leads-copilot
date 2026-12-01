/**
 * The Lead Copilot API (M3). pnpm --filter @lead-copilot/api dev
 * Serves /api, /events and /webhooks, plus the built console (apps/console/dist) when it exists:
 * one origin in production, no CORS (D24).
 */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.js";
import { loadApiConfig } from "./config.js";
import { StartupError, createProductionDeps } from "./deps.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

const config = loadApiConfig();
let started: Awaited<ReturnType<typeof createProductionDeps>>;
try {
  started = await createProductionDeps(config);
} catch (err) {
  console.error(err instanceof StartupError ? `Cannot start the API: ${err.message}` : err);
  process.exit(1);
}
const { deps, close } = started;
const app = createApp(deps);

const consoleDist = root("apps/console/dist");
if (existsSync(consoleDist)) {
  app.use("/*", serveStatic({ root: consoleDist }));
  const index = readFileSync(`${consoleDist}/index.html`, "utf8");
  app.get("*", (c) => c.html(index)); // client-side routes
}

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`API on http://localhost:${info.port}${existsSync(consoleDist) ? " (serving the built console)" : ""}`);
});

// Startup recovery: turns interrupted by a crash or restart run again (D22).
const recovered = await deps.runner.recover();
if (recovered.length > 0) console.log(`Recovering ${recovered.length} unfinished turn(s)`);

const shutdown = async () => {
  console.log("Shutting down: waiting for running turns");
  server.close();
  await close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
