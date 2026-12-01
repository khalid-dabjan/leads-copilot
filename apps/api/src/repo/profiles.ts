import { LeadProfile } from "@lead-copilot/shared";
import type { Q } from "../db.js";

export async function getProfile(sql: Q, conversationId: string): Promise<LeadProfile> {
  const rows = await sql<{ profile: unknown }[]>`SELECT profile FROM lead_profiles WHERE conversation_id = ${conversationId}`;
  return LeadProfile.parse(rows[0]?.profile ?? {});
}

export async function saveProfile(sql: Q, conversationId: string, profile: LeadProfile): Promise<void> {
  await sql`
    INSERT INTO lead_profiles (conversation_id, profile, updated_at) VALUES (${conversationId}, ${sql.json(profile as never)}, now())
    ON CONFLICT (conversation_id) DO UPDATE SET profile = excluded.profile, updated_at = now()`;
}
