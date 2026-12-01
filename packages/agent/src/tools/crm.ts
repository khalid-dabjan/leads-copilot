import { CrmContact, CrmLead, CrmUpsertResult } from "@lead-copilot/shared";
import { z } from "zod";
import { connectStdioServer } from "./connect.js";
import { callTool, type McpToolCaller } from "./mcp-client.js";

/** CRM tools the caller uses on approval (SPEC step 8). Same contract as the mcp-crm server. */
export type CrmTools = {
  findContact(phone: string): Promise<CrmContact | null>;
  upsertLead(lead: CrmLead): Promise<CrmUpsertResult>;
  addNote(contactId: string, text: string): Promise<{ noteId: string }>;
  listNotes(contactId: string): Promise<{ text: string; createdOn: string }[]>;
};

export function createMcpCrm(client: McpToolCaller): CrmTools {
  return {
    findContact: async (phone) => (await callTool(client, "find_contact", { phone }, z.object({ contact: CrmContact.nullable() }))).contact,
    upsertLead: (lead) => callTool(client, "upsert_lead", { lead: CrmLead.parse(lead) }, CrmUpsertResult),
    addNote: (contactId, text) => callTool(client, "add_note", { contactId, text }, z.object({ noteId: z.string() })),
    listNotes: async (contactId) => (await callTool(client, "list_notes", { contactId }, z.object({ notes: z.array(z.object({ text: z.string(), createdOn: z.string() })) }))).notes,
  };
}

/** Spawn mcp-crm over stdio for a CLI or eval run. */
export async function openCrm(options: { mcpEntry: string; mcpCwd: string; crmUrl: string; communities: readonly string[] }): Promise<{ tools: CrmTools; close: () => Promise<void> }> {
  const conn = await connectStdioServer({
    name: "crm",
    entry: options.mcpEntry,
    cwd: options.mcpCwd,
    env: { MOCK_CRM_URL: options.crmUrl, CRM_COMMUNITIES: options.communities.join(",") },
  });
  return { tools: createMcpCrm(conn.client), close: conn.close };
}
