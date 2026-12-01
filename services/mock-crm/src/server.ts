/** pnpm mock-crm — serve the messy mock CRM on MOCK_CRM_URL (default http://localhost:4010). State is in memory. */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createMockCrm } from "./app.js";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
if (existsSync(root(".env"))) process.loadEnvFile(root(".env"));

const url = new URL(process.env["MOCK_CRM_URL"] ?? "http://localhost:4010");
const seed = JSON.parse(readFileSync(root("data/mock-crm-contacts.json"), "utf8")) as unknown[];
const { app, records } = createMockCrm(seed);

serve({ fetch: app.fetch, port: Number(url.port || 4010), hostname: url.hostname }, (info) => {
  console.log(`mock CRM: ${records().length} contacts on http://${url.hostname}:${info.port}`);
});
