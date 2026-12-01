/**
 * mcp-inventory over stdio. Spawned by the CLI and the eval runner (and later the API).
 * Needs DATABASE_URL. Logs go to stderr: stdout is the MCP channel.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connectDb } from "./db.js";
import { createPgInventory } from "./repo.js";
import { createInventoryServer } from "./server.js";

const url = process.env["DATABASE_URL"];
if (!url) {
  console.error("mcp-inventory: DATABASE_URL is not set");
  process.exit(1);
}
const sql = connectDb(url);
const server = createInventoryServer(createPgInventory(sql));
await server.connect(new StdioServerTransport());

const shutdown = async () => {
  await server.close();
  await sql.end({ timeout: 2 });
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);
