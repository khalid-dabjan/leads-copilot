import type { Listing } from "@lead-copilot/shared";
import { connectStdioServer } from "./connect.js";
import { createInMemoryInventory } from "./in-memory-inventory.js";
import { createMcpInventory } from "./mcp-inventory.js";
import type { InventoryTools } from "./tools.js";

export const INVENTORY_KINDS = ["mcp", "memory"] as const;
export type InventoryKind = (typeof INVENTORY_KINDS)[number];

export type OpenedInventory = { kind: InventoryKind; tools: InventoryTools; close: () => Promise<void> };

/**
 * The inventory for a CLI or eval run: the mcp-inventory server over stdio (Postgres), or the
 * in-memory seed. Fails early with a hint when the MCP inventory is empty or unreachable.
 */
export async function openInventory(
  kind: InventoryKind,
  options: { listings: Listing[]; mcpEntry: string; mcpCwd: string; databaseUrl: string | undefined },
): Promise<OpenedInventory> {
  if (kind === "memory") return { kind, tools: createInMemoryInventory(options.listings), close: async () => {} };

  const hint = "Start Postgres and load the seed (docker compose up -d && pnpm db:migrate && pnpm db:load), or pass --inventory memory.";
  if (!options.databaseUrl) throw new Error(`DATABASE_URL is not set. ${hint}`);
  const conn = await connectStdioServer({ name: "inventory", entry: options.mcpEntry, cwd: options.mcpCwd, env: { DATABASE_URL: options.databaseUrl } });
  const tools = createMcpInventory(conn.client);
  try {
    const communities = await tools.listCommunities();
    if (communities.length === 0) throw new Error(`The Postgres inventory is empty. ${hint}`);
  } catch (err) {
    await conn.close();
    throw err instanceof Error && err.message.includes(hint) ? err : new Error(`mcp-inventory is not working: ${err instanceof Error ? err.message : String(err)}. ${hint}`);
  }
  return { kind, tools, close: conn.close };
}
