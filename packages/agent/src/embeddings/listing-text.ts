import { createHash } from "node:crypto";
import type { Listing } from "@lead-copilot/shared";

/** Bump when the text below changes: db:embed re-embeds every listing whose hash changed. */
export const LISTING_TEXT_VERSION = "listing-text.v1";
/** promptVersion for query embeddings in RunLogs. */
export const QUERY_TEXT_VERSION = "query.v1";

/** What gets embedded for a listing: its description plus the soft facts people ask about. */
export function listingEmbeddingText(l: Listing): string {
  return [
    l.description,
    l.view ? `View: ${l.view}.` : "",
    l.amenities.length > 0 ? `Amenities: ${l.amenities.join(", ")}.` : "",
    l.nearMetro ? "Near the metro." : "Not near the metro.",
    l.petsAllowed ? "Pet friendly." : "No pets.",
    l.furnished ? "Furnished." : "Unfurnished.",
    `Community: ${l.community}. Building: ${l.building}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function listingEmbeddingHash(l: Listing): string {
  return createHash("sha256").update(`${LISTING_TEXT_VERSION}\n${listingEmbeddingText(l)}`).digest("hex");
}
