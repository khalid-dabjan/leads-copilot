import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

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

/** Anything an MCP server object can be connected through (McpServer from the SDK). */
export type ConnectableServer = { connect(transport: Transport): Promise<void>; close(): Promise<void> };

/**
 * Connect to an MCP server running in this process over the SDK's in-memory transport (D30): the same
 * protocol and tool contract as stdio, without a child process. Used by the API in single-process demo mode.
 */
export async function connectInMemoryServer(name: string, server: ConnectableServer): Promise<McpConnection> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: `lead-copilot-${name}-client`, version: "0.1.0" });
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
