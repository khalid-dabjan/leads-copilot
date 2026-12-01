/**
 * Deterministic seed generator. Writes:
 *   data/agency.json             one demo agency + its agents
 *   data/listings.json           200 listings, validated against the shared Listing schema
 *   data/mock-crm-contacts.json  messy CRM records (mixed schemas, formats, duplicates)
 *
 * All data is synthetic. Community names are real; prices are rough approximations;
 * buildings, people, agencies and permit numbers are invented.
 *
 * Run: pnpm seed:generate
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { Listing } from "../packages/shared/src/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "data");

// ---------- deterministic RNG ----------
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261130);
const between = (min: number, max: number) => min + rand() * (max - min);
const int = (min: number, max: number) => Math.floor(between(min, max + 1));
const chance = (p: number) => rand() < p;
function pick<T>(items: readonly T[]): T {
  const item = items[Math.floor(rand() * items.length)];
  if (item === undefined) throw new Error("pick from empty list");
  return item;
}
function sample<T>(items: readonly T[], n: number): T[] {
  const copy = [...items];
  const out: T[] = [];
  while (out.length < n && copy.length) out.push(copy.splice(Math.floor(rand() * copy.length), 1)[0]!);
  return out;
}
const roundTo = (n: number, step: number) => Math.round(n / step) * step;

// ---------- agency ----------
const agency = {
  id: "agency_dune",
  name: "Dune & Co. Properties",
  toneGuide:
    "Warm, concise and professional. Short WhatsApp-style messages. Ask one or two questions at a time. " +
    "Use the lead's first name when known. No pressure tactics, no em dashes, at most one emoji per message.",
  agents: [
    { id: "agent_sara", name: "Sara Haddad", languages: ["en", "ar"], communities: ["Dubai Marina", "Jumeirah Lake Towers", "Palm Jumeirah"] },
    { id: "agent_omar", name: "Omar Farouk", languages: ["ar", "en"], communities: ["Downtown Dubai", "Business Bay", "Dubai Creek Harbour"] },
    { id: "agent_priya", name: "Priya Nair", languages: ["en", "hi"], communities: ["Jumeirah Village Circle", "Town Square", "Al Barsha"] },
    { id: "agent_daniel", name: "Daniel Brooks", languages: ["en"], communities: ["Dubai Hills Estate", "Arabian Ranches", "Damac Hills 2"] },
    { id: "agent_layla", name: "Layla Mansour", languages: ["ar", "en", "fr"], communities: ["Palm Jumeirah", "Downtown Dubai", "Dubai Hills Estate"] },
    { id: "agent_rakesh", name: "Rakesh Menon", languages: ["en", "ml"], communities: ["Dubai Silicon Oasis", "International City", "Mirdif"] },
  ],
};

// ---------- communities ----------
type PType = "apartment" | "villa" | "townhouse" | "penthouse";
type Band = Partial<Record<number, [number, number]>>; // bedrooms -> yearly rent range in AED thousands
interface Community {
  name: string;
  code: string;
  nearMetro: boolean;
  views: string[];
  rent: Partial<Record<PType, Band>>;
  psf: Partial<Record<PType, [number, number]>>; // sale price per sqft, AED
  offPlanShare: number;
}

const COMMUNITIES: Community[] = [
  { name: "Dubai Marina", code: "MAR", nearMetro: true, views: ["Marina", "Sea", "Partial sea", "City"], offPlanShare: 0.1,
    rent: { apartment: { 0: [70, 90], 1: [110, 150], 2: [160, 230], 3: [230, 330] }, penthouse: { 4: [450, 700] } },
    psf: { apartment: [1900, 2500], penthouse: [2600, 3400] } },
  { name: "Jumeirah Lake Towers", code: "JLT", nearMetro: true, views: ["Lake", "Golf course", "Community"], offPlanShare: 0.05,
    rent: { apartment: { 0: [55, 70], 1: [85, 110], 2: [130, 170], 3: [180, 230] } },
    psf: { apartment: [1400, 1800] } },
  { name: "Downtown Dubai", code: "DTN", nearMetro: true, views: ["Burj Khalifa", "Fountain", "Boulevard", "City"], offPlanShare: 0.2,
    rent: { apartment: { 0: [85, 110], 1: [130, 180], 2: [200, 300], 3: [320, 450] }, penthouse: { 4: [650, 950] } },
    psf: { apartment: [2700, 3600], penthouse: [3800, 5000] } },
  { name: "Business Bay", code: "BBY", nearMetro: true, views: ["Canal", "Burj Khalifa", "City"], offPlanShare: 0.3,
    rent: { apartment: { 0: [65, 85], 1: [95, 130], 2: [150, 200], 3: [220, 300] } },
    psf: { apartment: [1900, 2400] } },
  { name: "Jumeirah Village Circle", code: "JVC", nearMetro: false, views: ["Community", "Pool", "Park"], offPlanShare: 0.3,
    rent: { apartment: { 0: [48, 62], 1: [68, 88], 2: [100, 130] }, townhouse: { 3: [150, 185], 4: [175, 210] } },
    psf: { apartment: [1150, 1500], townhouse: [1100, 1400] } },
  { name: "Palm Jumeirah", code: "PLM", nearMetro: false, views: ["Sea", "Atlantis", "Skyline", "Garden"], offPlanShare: 0.15,
    rent: { apartment: { 1: [170, 240], 2: [260, 380], 3: [380, 550] }, villa: { 4: [900, 1400], 5: [1300, 2000] } },
    psf: { apartment: [3200, 4800], villa: [5000, 8000] } },
  { name: "Dubai Hills Estate", code: "DHE", nearMetro: false, views: ["Park", "Golf course", "Community", "Burj Khalifa"], offPlanShare: 0.25,
    rent: { apartment: { 1: [100, 135], 2: [150, 200], 3: [220, 280] }, townhouse: { 3: [260, 330], 4: [320, 400] }, villa: { 4: [450, 650], 5: [600, 900] } },
    psf: { apartment: [2100, 2600], townhouse: [1900, 2400], villa: [2200, 2800] } },
  { name: "Arabian Ranches", code: "ARR", nearMetro: false, views: ["Golf course", "Community", "Park"], offPlanShare: 0.05,
    rent: { townhouse: { 3: [210, 260] }, villa: { 3: [250, 320], 4: [300, 400], 5: [400, 550] } },
    psf: { townhouse: [1500, 1800], villa: [1600, 2000] } },
  { name: "Dubai Creek Harbour", code: "DCH", nearMetro: false, views: ["Creek", "Burj Khalifa", "Wildlife sanctuary"], offPlanShare: 0.5,
    rent: { apartment: { 1: [95, 125], 2: [140, 185], 3: [200, 260] } },
    psf: { apartment: [2200, 2700] } },
  { name: "Al Barsha", code: "BAR", nearMetro: true, views: ["Community", "City"], offPlanShare: 0.05,
    rent: { apartment: { 0: [48, 60], 1: [70, 90], 2: [100, 125], 3: [130, 160] } },
    psf: { apartment: [1100, 1400] } },
  { name: "Dubai Silicon Oasis", code: "DSO", nearMetro: false, views: ["Community", "Pool"], offPlanShare: 0.1,
    rent: { apartment: { 0: [40, 50], 1: [55, 70], 2: [80, 95] } },
    psf: { apartment: [850, 1100] } },
  { name: "Town Square", code: "TSQ", nearMetro: false, views: ["Park", "Community", "Pool"], offPlanShare: 0.2,
    rent: { apartment: { 1: [55, 70], 2: [75, 95] }, townhouse: { 3: [110, 140], 4: [130, 160] } },
    psf: { apartment: [1050, 1300], townhouse: [1000, 1250] } },
  { name: "Mirdif", code: "MRD", nearMetro: false, views: ["Community", "Garden"], offPlanShare: 0,
    rent: { apartment: { 1: [60, 75], 2: [85, 105] }, villa: { 3: [160, 210], 4: [190, 250], 5: [230, 300] } },
    psf: { apartment: [950, 1200], villa: [1000, 1300] } },
  { name: "Damac Hills 2", code: "DH2", nearMetro: false, views: ["Community", "Park"], offPlanShare: 0.15,
    rent: { townhouse: { 3: [95, 130], 4: [120, 155] } },
    psf: { townhouse: [850, 1100] } },
  { name: "International City", code: "INT", nearMetro: false, views: ["Community"], offPlanShare: 0,
    rent: { apartment: { 0: [33, 42], 1: [45, 58] } },
    psf: { apartment: [650, 850] } },
];

const SIZE: Record<PType, Partial<Record<number, [number, number]>>> = {
  apartment: { 0: [380, 520], 1: [650, 900], 2: [1000, 1450], 3: [1500, 2100] },
  penthouse: { 4: [2800, 4800] },
  townhouse: { 3: [1900, 2600], 4: [2300, 3200] },
  villa: { 3: [2400, 3300], 4: [3000, 4500], 5: [4200, 7500] },
};

const PREFIX = ["Azure", "Cedar", "Lumen", "Orchid", "Sable", "Coral", "Meridian", "Solace", "Vista", "Aurum", "Palmera", "Serene", "Nova", "Iris", "Opal", "Larimar", "Saffron", "Juniper"];
const TOWER_SUFFIX = ["Residences", "Tower", "Heights", "Court", "One", "Place"];
const VILLA_SUFFIX = ["Cluster", "Gardens", "Terraces", "Grove"];
const buildingsByCommunity = new Map<string, { tower: string[]; low: string[] }>(
  COMMUNITIES.map((c) => [
    c.name,
    {
      tower: sample(PREFIX, 4).map((p) => `${p} ${pick(TOWER_SUFFIX)}`),
      low: sample(PREFIX, 3).map((p) => `${p} ${pick(VILLA_SUFFIX)}`),
    },
  ]),
);

const APT_AMENITIES = ["Pool", "Gym", "Covered parking", "Concierge", "Kids play area", "Balcony", "Built-in wardrobes", "Storage room", "Chiller free", "Shared jacuzzi"];
const VILLA_AMENITIES = ["Private garden", "Private pool", "Maid's room", "Study", "Covered parking", "Community pool", "Smart home", "Storage room", "Kids play area"];

const PROPER_VIEWS = new Set(["Burj Khalifa", "Atlantis", "Marina"]);
const label = (beds: number, type: PType) => (beds === 0 ? "studio" : `${beds}-bedroom ${type}`);
const fmtDate = (d: Date) => d.toISOString().slice(0, 10);

// ---------- listings ----------
const listings: z.infer<typeof Listing>[] = [];
const counters = { rent: 0, sale: 0 };

for (let i = 0; i < 200; i++) {
  const c = pick(COMMUNITIES);
  const purpose = chance(0.6) ? "rent" : "sale";
  const types = Object.keys(c.rent) as PType[];
  const type = pick(types);
  const bedOptions = Object.keys(c.rent[type]!).map(Number);
  const beds = pick(bedOptions);
  const [sMin, sMax] = SIZE[type][beds] ?? [800, 1200];
  const size = roundTo(between(sMin, sMax), 5);

  let price: number;
  let offPlan = false;
  if (purpose === "rent") {
    const [rMin, rMax] = c.rent[type]![beds]!;
    price = roundTo(between(rMin, rMax) * 1000, 1000);
  } else {
    const [pMin, pMax] = c.psf[type]!;
    offPlan = chance(c.offPlanShare);
    const psf = between(pMin, pMax) * (offPlan ? 0.95 : 1);
    price = roundTo(size * psf, 5000);
  }

  const isLow = type === "villa" || type === "townhouse";
  const b = buildingsByCommunity.get(c.name)!;
  const building = isLow ? `${pick(b.low)}, Street ${int(1, 40)}` : pick(b.tower);
  const amenities = sample(isLow ? VILLA_AMENITIES : APT_AMENITIES, int(3, 6));
  const furnished = purpose === "rent" ? chance(0.4) : chance(0.15);
  const pets = isLow ? chance(0.7) : chance(0.25);
  const view = pick(c.views);
  const statusRoll = rand();
  const status = statusRoll < 0.9 ? "active" : statusRoll < 0.96 ? "reserved" : "off_market";

  const availableFrom =
    purpose === "rent" ? fmtDate(new Date(Date.UTC(2026, 11, 1) + int(0, 120) * 86_400_000)) : null;
  const handoverQuarter = offPlan ? `${int(2027, 2029)}-Q${int(1, 4)}` : null;
  const cheques = purpose === "rent" ? pick([1, 2, 4, 4, 4, 6]) : null;

  counters[purpose]++;
  const reference = `DNC-${purpose === "rent" ? "R" : "S"}-${c.code}-${String(counters[purpose]).padStart(3, "0")}`;
  const agentPool = agency.agents.filter((a) => a.communities.includes(c.name));
  const agent = agentPool.length ? pick(agentPool) : pick(agency.agents);

  const parts = [
    `${furnished ? "Furnished" : "Unfurnished"} ${label(beds, type)} ${purpose === "rent" ? "for rent" : "for sale"} in ${building}, ${c.name}.`,
    `${size.toLocaleString("en-US")} sqft with ${PROPER_VIEWS.has(view) ? view : view.toLowerCase()} views.`,
    `Features: ${amenities.join(", ").toLowerCase()}.`,
    c.nearMetro ? "Walking distance to the metro." : "Car recommended; good road access.",
    pets ? "Pet friendly." : "",
    purpose === "rent"
      ? `Available from ${availableFrom}, ${cheques} cheque${cheques === 1 ? "" : "s"}.`
      : offPlan
        ? `Off-plan, expected handover ${handoverQuarter}. Developer payment plan available.`
        : "Ready to move in.",
  ].filter(Boolean);

  listings.push(
    Listing.parse({
      id: `lst_${String(i + 1).padStart(4, "0")}`,
      agencyId: agency.id,
      agentId: agent.id,
      reference,
      purpose,
      propertyType: type,
      community: c.name,
      building,
      bedrooms: beds,
      bathrooms: Math.max(1, beds + (isLow ? 1 : chance(0.5) ? 1 : 0)),
      sizeSqft: size,
      priceAed: price,
      cheques,
      furnished,
      completionStatus: offPlan ? "off_plan" : "ready",
      handoverQuarter,
      availableFrom,
      view,
      amenities,
      nearMetro: c.nearMetro,
      petsAllowed: pets,
      permitNumber: `PERMIT-DEMO-${int(100000, 999999)}`,
      description: parts.join(" "),
      status,
    }),
  );
}

// ---------- messy CRM ----------
interface Person {
  first: string;
  last: string;
  arabicName?: string;
  local: string; // 9 digits after country code for UAE, or full intl
  country: "AE" | "GB" | "IN" | "RU" | "DE";
  email: string | null;
  area: string;
  budget: number;
  beds: number;
}

const FIRST = ["Ahmed", "Fatima", "Mohammed", "Aisha", "Omar", "Noura", "Rahul", "Ananya", "James", "Emily", "Dmitri", "Olga", "Hassan", "Mariam", "Karim", "Lina", "Arjun", "Sophie", "Yusuf", "Hana", "Thomas", "Reem", "Vikram", "Elena"];
const LAST = ["Al Mansoori", "Khalil", "Haddad", "Sharma", "Patel", "Smith", "Ivanov", "Nasser", "Saleh", "Menon", "Wright", "Petrova", "Al Suwaidi", "Rahman", "Fischer", "Darwish", "Iyer", "Morgan"];
const LAST_AR: Record<string, string> = { "Al Mansoori": "المنصوري", Khalil: "خليل", Haddad: "حداد", Nasser: "ناصر", Saleh: "صالح", "Al Suwaidi": "السويدي", Rahman: "الرحمن", Darwish: "درويش" };
const ARABIC: Record<string, string> = { Ahmed: "أحمد", Fatima: "فاطمة", Mohammed: "محمد", Aisha: "عائشة", Omar: "عمر", Noura: "نورة", Hassan: "حسن", Mariam: "مريم", Yusuf: "يوسف", Reem: "ريم" };
const AREA_ALIASES: Record<string, string[]> = {
  "Dubai Marina": ["Marina", "Dubai Marina", "marina"],
  "Jumeirah Lake Towers": ["JLT", "Jumeirah Lakes", "jlt"],
  "Downtown Dubai": ["Downtown", "DT", "Downtown Dubai"],
  "Business Bay": ["BB", "Business Bay", "bus. bay"],
  "Jumeirah Village Circle": ["JVC", "Jumeirah Village", "jvc"],
  "Dubai Hills Estate": ["Dubai Hills", "DHE"],
};

const people: Person[] = Array.from({ length: 48 }, () => {
  const first = pick(FIRST);
  const last = pick(LAST);
  const country = chance(0.75) ? "AE" : pick(["GB", "IN", "RU", "DE"] as const);
  const local =
    country === "AE"
      ? `${pick(["50", "52", "54", "55", "56", "58"])}${int(1000000, 9999999)}`
      : country === "GB"
        ? `7${int(100000000, 999999999)}`
        : country === "IN"
          ? `9${int(100000000, 999999999)}`
          : country === "RU"
            ? `9${int(100000000, 999999999)}`
            : `15${int(10000000, 99999999)}`;
  const area = pick(Object.keys(AREA_ALIASES));
  return {
    first,
    last,
    arabicName: ARABIC[first] && LAST_AR[last] && chance(0.6) ? `${ARABIC[first]} ${LAST_AR[last]}` : undefined,
    local,
    country,
    email: chance(0.7) ? `${first}.${last}`.toLowerCase().replace(/\s+/g, "") + `@example.com` : null,
    area,
    budget: chance(0.6) ? roundTo(between(60, 250), 5) * 1000 : roundTo(between(0.8, 4.5), 0.05) * 1_000_000,
    beds: int(0, 4),
  };
});

const CC: Record<Person["country"], string> = { AE: "971", GB: "44", IN: "91", RU: "7", DE: "49" };
function phoneVariant(p: Person): string {
  const full = `${CC[p.country]}${p.local}`;
  if (p.country !== "AE") return pick([`+${full}`, `00${full}`, `+${CC[p.country]} ${p.local}`]);
  const l = p.local;
  return pick([
    `+${full}`,
    `0${l}`,
    `0${l.slice(0, 2)} ${l.slice(2, 5)} ${l.slice(5)}`,
    `971 ${l.slice(0, 2)} ${l.slice(2)}`,
    `00${full}`,
    `+971-${l.slice(0, 2)}-${l.slice(2)}`,
  ]);
}
function budgetVariant(n: number): string {
  if (n >= 1_000_000) return pick([`AED ${(n / 1_000_000).toFixed(1)}M`, n.toLocaleString("en-US"), `${(n / 1_000_000).toFixed(2)} mil`, `${n}`]);
  return pick([`${n / 1000}k`, `AED ${n.toLocaleString("en-US")}`, `${n}`, `${n / 1000}K/yr`]);
}
const STATUS_TEXT = ["Hot", "hot lead", "FOLLOW UP", "f/up", "Cold", "not interested", "Viewing booked", "viewing done", "New", "new lead", "No answer", "NA - call later", "Closed won", "lost - went with other agent", ""];
function randomDate(): Date {
  return new Date(Date.UTC(2025, 0, 1) + int(0, 690) * 86_400_000 + int(8, 20) * 3_600_000);
}

let legacyId = 1000;
let manualId = 3000;
function crmRecord(p: Person, era: "excel" | "webform" | "manual"): Record<string, unknown> {
  const d = randomDate();
  const area = pick(AREA_ALIASES[p.area] ?? [p.area]);
  const bedsText = p.beds === 0 ? pick(["Studio", "studio", "0BR"]) : pick([`${p.beds}BR`, `${p.beds} bed`, `${p.beds}`]);
  if (era === "excel") {
    return {
      ID: `C-${++legacyId}`,
      "Full Name": p.arabicName ?? `${p.first} ${p.last}`,
      Mobile: phoneVariant(p),
      Email: p.email ?? "",
      Status: pick(STATUS_TEXT),
      Created: `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`,
      Budget: budgetVariant(p.budget),
      Area: area,
      Notes: pick(["", "wants high floor", "has 2 cats", "company lease", "call after 6pm", "relocating from London", "looking for investment, ROI focused"]),
    };
  }
  if (era === "webform") {
    return {
      id: `c_${Math.floor(rand() * 0xffffffff).toString(16).padStart(8, "0")}`,
      first_name: p.first,
      last_name: p.last,
      phone_no: phoneVariant(p),
      email: p.email,
      lead_status: pick(STATUS_TEXT).toUpperCase() || null,
      created_at: d.toISOString(),
      budget_aed: budgetVariant(p.budget),
      preferred_area: area,
      bedrooms: bedsText,
    };
  }
  return {
    contactId: ++manualId,
    name: chance(0.3) ? p.first : `${p.first} ${p.last}`,
    phone: phoneVariant(p),
    status: pick(STATUS_TEXT),
    createdOn: d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }),
    custom: { Budget: budgetVariant(p.budget), Beds: bedsText, Location: area },
  };
}

const crm: Record<string, unknown>[] = [];
const eras = ["excel", "webform", "manual"] as const;
people.forEach((p, i) => {
  crm.push(crmRecord(p, pick(eras)));
  // About 1 in 5 people exist twice, entered at different times in a different format.
  if (i % 5 === 0) crm.push(crmRecord(p, pick(eras)));
});
// A few broken records every real CRM has.
crm.push({ ID: `C-${++legacyId}`, "Full Name": "test test", Mobile: "123", Email: "test@test.com", Status: "", Created: "", Budget: "", Area: "", Notes: "" });
crm.push({ contactId: ++manualId, name: "", phone: "", status: "New", createdOn: "", custom: {} });
// Shuffle so duplicates are not adjacent.
for (let i = crm.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [crm[i], crm[j]] = [crm[j]!, crm[i]!];
}

// ---------- write ----------
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "agency.json"), JSON.stringify(agency, null, 2) + "\n");
writeFileSync(join(OUT, "listings.json"), JSON.stringify(listings, null, 2) + "\n");
writeFileSync(join(OUT, "mock-crm-contacts.json"), JSON.stringify(crm, null, 2) + "\n");

const byPurpose = listings.reduce<Record<string, number>>((acc, l) => ((acc[l.purpose] = (acc[l.purpose] ?? 0) + 1), acc), {});
const offPlan = listings.filter((l) => l.completionStatus === "off_plan").length;
const notActive = listings.filter((l) => l.status !== "active").length;
console.log(
  `listings: ${listings.length} (${JSON.stringify(byPurpose)}, off-plan ${offPlan}, not active ${notActive}); ` +
    `crm records: ${crm.length} from ${people.length} people`,
);
