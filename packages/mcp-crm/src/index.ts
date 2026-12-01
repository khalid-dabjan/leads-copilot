/**
 * MCP server over a CRM adapter (M2). Tools: find_contact, upsert_lead, add_note.
 * The adapter hides each agency's CRM quirks. See docs/DECISIONS.md D5, D20.
 */
export { createCrmServer, SERVER_NAME, describeError } from "./server.js";
export { createMockCrmAdapter, droppedFields, type FetchLike } from "./mock-crm-adapter.js";
export { CrmError, type CrmAdapter } from "./adapter.js";
export * from "./normalize.js";
