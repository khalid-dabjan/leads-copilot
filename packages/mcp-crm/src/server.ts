import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CrmContact, CrmLead, CrmUpsertResult } from "@lead-copilot/shared";
import { z } from "zod";
import type { CrmAdapter } from "./adapter.js";

export const SERVER_NAME = "lead-copilot-crm";

/** Connection errors (AggregateError, ECONNREFUSED) often have an empty message; fall back to their code. */
export function describeError(err: unknown): string {
  if (err instanceof AggregateError && err.errors.length > 0) return describeError(err.errors[0]);
  if (err instanceof Error) {
    const cause = (err as { cause?: unknown }).cause;
    const code = (err as { code?: unknown }).code;
    if (!err.message && cause) return describeError(cause);
    const base = err.message || (typeof code === "string" ? code : err.name);
    return cause && err.message === "fetch failed" ? `${base}: ${describeError(cause)}` : base;
  }
  return String(err);
}

async function safely<T extends Record<string, unknown>>(name: string, fn: () => Promise<T>) {
  try {
    const value = await fn();
    return { content: [{ type: "text" as const, text: JSON.stringify(value) }], structuredContent: value };
  } catch (err) {
    const message = describeError(err);
    console.error(`mcp-crm: ${name} failed: ${message}`);
    return { isError: true, content: [{ type: "text" as const, text: message }] };
  }
}

/** MCP server over a CRM adapter (D5, D20). The agent sees CrmLead and CrmContact, never the CRM's own shapes. */
export function createCrmServer(adapter: CrmAdapter): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: "0.1.0" });

  server.registerTool(
    "find_contact",
    {
      description: "Find the CRM contact for a phone number (any format; matched on full E.164). Duplicate records are merged.",
      inputSchema: { phone: z.string() },
      outputSchema: z.object({ contact: CrmContact.nullable() }),
    },
    async ({ phone }) => safely("find_contact", async () => ({ contact: await adapter.findContact(phone) })),
  );

  server.registerTool(
    "upsert_lead",
    {
      description:
        "Create or update the contact for lead.phoneE164. Status never moves backwards (lost only when asked). Fields the record cannot store and a changed summary are added as notes, once.",
      inputSchema: { lead: CrmLead },
      outputSchema: CrmUpsertResult,
    },
    async ({ lead }) => safely("upsert_lead", () => adapter.upsertLead(lead)),
  );

  server.registerTool(
    "add_note",
    {
      description: "Add a note to a CRM contact.",
      inputSchema: { contactId: z.string(), text: z.string().min(1) },
      outputSchema: z.object({ noteId: z.string() }),
    },
    async ({ contactId, text }) => safely("add_note", () => adapter.addNote(contactId, text)),
  );

  server.registerTool(
    "list_notes",
    {
      description: "Notes on a CRM contact, oldest first.",
      inputSchema: { contactId: z.string() },
      outputSchema: z.object({ notes: z.array(z.object({ text: z.string(), createdOn: z.string() })) }),
    },
    async ({ contactId }) => safely("list_notes", async () => ({ notes: await adapter.listNotes(contactId) })),
  );

  return server;
}
