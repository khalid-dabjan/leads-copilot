/**
 * Deliberately messy CRM (M2). Serves data/mock-crm-contacts.json over REST. See app.ts for the quirks.
 * GET /contacts?q=&page=, GET /contacts/:id, POST /contacts, PATCH /contacts/:id,
 * GET|POST /contacts/:id/notes
 */
export { createMockCrm, recordId, PAGE_SIZE, type MockCrm } from "./app.js";
