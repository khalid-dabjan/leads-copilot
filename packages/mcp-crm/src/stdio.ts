/**
 * mcp-crm over stdio. Needs MOCK_CRM_URL; CRM_COMMUNITIES (comma-separated canonical community
 * names) lets the adapter read area names it does not have a nickname for. Logs go to stderr.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMockCrmAdapter } from "./mock-crm-adapter.js";
import { createCrmServer } from "./server.js";

const baseUrl = process.env["MOCK_CRM_URL"];
if (!baseUrl) {
  console.error("mcp-crm: MOCK_CRM_URL is not set");
  process.exit(1);
}
const communities = (process.env["CRM_COMMUNITIES"] ?? "")
  .split(",")
  .map((c) => c.trim())
  .filter(Boolean);
const server = createCrmServer(createMockCrmAdapter({ baseUrl, communities }));
await server.connect(new StdioServerTransport());

const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);
