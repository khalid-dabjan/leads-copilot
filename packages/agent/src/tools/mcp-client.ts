import type { z } from "zod";

/** The one Client method the adapters use. Injected, so the agent stays pure and tests can pass an in-memory client. */
export type McpToolCaller = {
  callTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<unknown>;
};

export class McpToolError extends Error {
  override name = "McpToolError";
}

/** Call a tool and validate its structuredContent with the shared schema. */
export async function callTool<T extends z.ZodType>(client: McpToolCaller, name: string, args: Record<string, unknown>, schema: T): Promise<z.infer<T>> {
  const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: unknown; content?: { type: string; text?: string }[] };
  if (res.isError) {
    const text = res.content?.map((c) => c.text ?? "").join(" ") ?? "";
    throw new McpToolError(`${name} failed: ${text}`);
  }
  const parsed = schema.safeParse(res.structuredContent);
  if (!parsed.success) throw new McpToolError(`${name} returned an unexpected shape: ${parsed.error.message}`);
  return parsed.data;
}
