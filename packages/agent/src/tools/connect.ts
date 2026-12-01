import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

export type McpConnection = { client: Client; close: () => Promise<void> };

/**
 * Spawn an MCP server written in TypeScript (run with tsx) and connect to it over stdio.
 * Only the listed env vars are passed through, on top of the SDK's safe defaults.
 */
export async function connectStdioServer(options: { name: string; entry: string; cwd: string; env: Record<string, string | undefined> }): Promise<McpConnection> {
  const env = { ...getDefaultEnvironment(), ...Object.fromEntries(Object.entries(options.env).filter((e): e is [string, string] => e[1] !== undefined)) };
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", options.entry],
    cwd: options.cwd,
    env,
    stderr: "inherit",
  });
  const client = new Client({ name: `lead-copilot-${options.name}-client`, version: "0.1.0" });
  await client.connect(transport);
  return { client, close: () => client.close() };
}
