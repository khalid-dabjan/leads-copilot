import type { Agency, Listing } from "@lead-copilot/shared";
import type { Db } from "./db.js";

/**
 * Upsert the agency, its agents and the listings. Idempotent. Never touches embedding columns:
 * db:embed decides from embedding_input_hash whether a listing's text changed.
 */
export async function loadSeed(sql: Db, agency: Agency, listings: Listing[]): Promise<{ agents: number; listings: number }> {
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO agencies (id, name, tone_guide) VALUES (${agency.id}, ${agency.name}, ${agency.toneGuide})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, tone_guide = excluded.tone_guide`;

    for (const a of agency.agents) {
      await tx`
        INSERT INTO agents (id, agency_id, name, languages, communities)
        VALUES (${a.id}, ${agency.id}, ${a.name}, ${a.languages}::text[], ${a.communities}::text[])
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, languages = excluded.languages, communities = excluded.communities`;
    }

    for (const l of listings) {
      await tx`
        INSERT INTO listings (
          id, agency_id, agent_id, reference, purpose, property_type, community, building, bedrooms, bathrooms,
          size_sqft, price_aed, cheques, furnished, completion_status, handover_quarter, available_from, view,
          amenities, near_metro, pets_allowed, permit_number, description, status
        ) VALUES (
          ${l.id}, ${l.agencyId}, ${l.agentId}, ${l.reference}, ${l.purpose}, ${l.propertyType}, ${l.community}, ${l.building},
          ${l.bedrooms}, ${l.bathrooms}, ${l.sizeSqft}, ${l.priceAed}, ${l.cheques}, ${l.furnished}, ${l.completionStatus},
          ${l.handoverQuarter}, ${l.availableFrom}::date, ${l.view}, ${l.amenities}::text[], ${l.nearMetro}, ${l.petsAllowed},
          ${l.permitNumber}, ${l.description}, ${l.status}
        )
        ON CONFLICT (id) DO UPDATE SET
          agency_id = excluded.agency_id, agent_id = excluded.agent_id, reference = excluded.reference, purpose = excluded.purpose,
          property_type = excluded.property_type, community = excluded.community, building = excluded.building,
          bedrooms = excluded.bedrooms, bathrooms = excluded.bathrooms, size_sqft = excluded.size_sqft, price_aed = excluded.price_aed,
          cheques = excluded.cheques, furnished = excluded.furnished, completion_status = excluded.completion_status,
          handover_quarter = excluded.handover_quarter, available_from = excluded.available_from, view = excluded.view,
          amenities = excluded.amenities, near_metro = excluded.near_metro, pets_allowed = excluded.pets_allowed,
          permit_number = excluded.permit_number, description = excluded.description, status = excluded.status`;
    }
  });
  return { agents: agency.agents.length, listings: listings.length };
}
