import type { CrmContact, CrmLead, CrmUpsertResult } from "@lead-copilot/shared";

/**
 * What mcp-crm needs from an agency's CRM. One implementation per CRM product; the agent, prompts
 * and evals never change when an agency brings a new CRM (D5, D20).
 */
export type CrmAdapter = {
  /** The contact for this phone number (any format; matched on full E.164), duplicates merged. */
  findContact(phone: string): Promise<CrmContact | null>;
  /** Create or update the contact for lead.phoneE164, and add the summary as a note when it changed. */
  upsertLead(lead: CrmLead): Promise<CrmUpsertResult>;
  addNote(contactId: string, text: string): Promise<{ noteId: string }>;
  /** Notes on a contact, oldest first. */
  listNotes(contactId: string): Promise<{ text: string; createdOn: string }[]>;
};

export class CrmError extends Error {
  override name = "CrmError";
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
