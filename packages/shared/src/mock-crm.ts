import { z } from "zod";

/**
 * The mock CRM's wire format (services/mock-crm), as messy as a real agency CRM: three record shapes
 * from three eras of the product, free-text statuses, phones and dates in many formats. Only the
 * mock and its adapter (packages/mcp-crm) use these; the rest of the system sees CrmLead.
 */

/** Oldest records: snake_case. */
export const MockCrmRecordA = z
  .object({
    id: z.string(),
    first_name: z.string(),
    last_name: z.string(),
    phone_no: z.string(),
    email: z.string().nullable(),
    lead_status: z.string().nullable(),
    created_at: z.string(),
    budget_aed: z.string(),
    preferred_area: z.string(),
    bedrooms: z.string(),
  })
  .strict();

/** Spreadsheet import: Title Case keys with spaces. */
export const MockCrmRecordB = z
  .object({
    ID: z.string(),
    "Full Name": z.string(),
    Mobile: z.string(),
    Email: z.string(),
    Status: z.string(),
    Created: z.string(),
    Budget: z.string(),
    Area: z.string(),
    Notes: z.string(),
  })
  .strict();

/** Current API: camelCase, numeric id, preferences under `custom`. New contacts are stored this way. */
export const MockCrmRecordC = z
  .object({
    contactId: z.number().int(),
    name: z.string(),
    phone: z.string(),
    status: z.string(),
    createdOn: z.string(),
    custom: z.object({ Budget: z.string().optional(), Beds: z.string().optional(), Location: z.string().optional() }).strict(),
  })
  .strict();

export const MockCrmRecord = z.union([MockCrmRecordA, MockCrmRecordB, MockCrmRecordC]);
export type MockCrmRecord = z.infer<typeof MockCrmRecord>;

/** POST /contacts and PATCH /contacts/:id bodies use the current (camelCase) field names. */
export const MockCrmWrite = z.object({
  name: z.string().optional(),
  phone: z.string().optional(),
  status: z.string().optional(),
  custom: z.object({ Budget: z.string().optional(), Beds: z.string().optional(), Location: z.string().optional() }).optional(),
});
export type MockCrmWrite = z.infer<typeof MockCrmWrite>;

export const MockCrmListResponse = z.object({ results: z.array(MockCrmRecord), page: z.number().int(), has_more: z.boolean() });
export type MockCrmListResponse = z.infer<typeof MockCrmListResponse>;

export const MockCrmNote = z.object({ id: z.string(), contactId: z.string(), text: z.string(), createdOn: z.string() });
export type MockCrmNote = z.infer<typeof MockCrmNote>;
