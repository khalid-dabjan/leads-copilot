import { LeadProfile, REQUIRED_FIELDS, type LeadProfilePatch } from "@lead-copilot/shared";

/** Apply an extractor patch. Fields absent from the patch keep their value; arrays are replaced, not merged. */
export function mergeProfile(profile: LeadProfile, patch: LeadProfilePatch): LeadProfile {
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  return LeadProfile.parse({ ...profile, ...defined });
}

/** Required fields still unknown for the lead's intent. Computed here, not trusted from the model. */
export function missingFields(profile: LeadProfile): (keyof LeadProfile)[] {
  if (profile.intent === "unknown") return ["intent"];
  return REQUIRED_FIELDS[profile.intent].filter((field) => isUnknown(profile[field]));
}

function isUnknown(value: unknown): boolean {
  return value === null || value === "unknown" || (Array.isArray(value) && value.length === 0);
}

/** An ISO date (YYYY-MM-DD) from `moveIn`, or null when it is free text like "ASAP". */
export function moveInDate(profile: LeadProfile): string | null {
  return profile.moveIn !== null && /^\d{4}-\d{2}-\d{2}$/.test(profile.moveIn) ? profile.moveIn : null;
}
