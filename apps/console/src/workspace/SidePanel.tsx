import type { ConsoleDraft, ConversationDetail, CrmView, LeadProfile, ListingCard } from "@lead-copilot/shared";
import type { ReactNode } from "react";
import { aed, capitalize, isArabic, phone, relative, seconds, shortDate, usd } from "../lib/format.js";
import { Refresh } from "../components/icons.js";
import { Button, cx, Pill, SectionLabel, Status, Tabs } from "../components/ui.js";

export type SideTab = "profile" | "listings" | "crm" | "run";

type Props = {
  conversation: ConversationDetail;
  draft: ConsoleDraft | null;
  crm: { view: CrmView | null; loading: boolean; error: string | null };
  onRetryCrm: () => void;
  tab: SideTab;
  onTab: (t: SideTab) => void;
  highlightListing: string | null;
  holdFlash: boolean;
  now: number;
};

export function SidePanel({ conversation, draft, crm, onRetryCrm, tab, onTab, highlightListing, holdFlash, now }: Props) {
  return (
    <aside aria-label="Lead details" className="flex h-full w-[360px] shrink-0 flex-col border-l border-zinc-200 bg-white">
      <Tabs<SideTab>
        value={tab}
        onChange={onTab}
        tabs={[
          { id: "profile", label: "Profile" },
          { id: "listings", label: "Listings", badge: draft && draft.listings.length > 0 ? <span className="tnum text-[11px] text-zinc-400">{draft.listings.length}</span> : undefined },
          { id: "crm", label: "CRM" },
          { id: "run", label: "Run" },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "profile" && <ProfileTab c={conversation} action={draft?.action ?? null} holdFlash={holdFlash} />}
        {tab === "listings" && <ListingsTab draft={draft} highlight={highlightListing} />}
        {tab === "crm" && <CrmTab c={conversation} crm={crm} onRetry={onRetryCrm} now={now} />}
        {tab === "run" && <RunTab c={conversation} draft={draft} />}
      </div>
    </aside>
  );
}

// ---------- Profile ----------

const FIELD_LABEL: Partial<Record<keyof LeadProfile, string>> = {
  name: "Name",
  language: "Language",
  intent: "Intent",
  buyerType: "Buyer type",
  communities: "Communities",
  propertyTypes: "Property type",
  bedroomsMin: "Bedrooms",
  budgetMaxAed: "Budget",
  moveIn: "Move-in",
  financing: "Financing",
  petsAllowed: "Pets",
  furnished: "Furnished",
  chequesPreferred: "Cheques",
  mustHaves: "Must have",
  niceToHaves: "Nice to have",
  enquiredListingRef: "Asked about",
  notes: "Notes",
};

/** Fields that matter for the lead's intent, in display order. Rent has no buyer type or financing; buy has no cheques or furnishing. */
const COMMON: (keyof LeadProfile)[] = ["name", "language", "intent", "communities", "propertyTypes", "bedroomsMin", "budgetMaxAed", "moveIn"];
const TAIL: (keyof LeadProfile)[] = ["mustHaves", "niceToHaves", "enquiredListingRef", "notes"];
const FIELDS_FOR: Record<LeadProfile["intent"], (keyof LeadProfile)[]> = {
  rent: [...COMMON, "petsAllowed", "furnished", "chequesPreferred", ...TAIL],
  buy: [...COMMON, "buyerType", "financing", "petsAllowed", ...TAIL],
  unknown: [...COMMON, ...TAIL],
};

const MISSING_LABEL: Record<string, string> = {
  intent: "rent or buy",
  communities: "area",
  bedroomsMin: "bedrooms",
  budgetMaxAed: "budget",
  moveIn: "move-in date",
  financing: "cash or mortgage",
  buyerType: "investor or end user",
};
const LANGUAGE: Record<string, string> = { en: "English", ar: "Arabic", arabizi: "Arabizi", mixed: "Mixed", other: "Other" };

function profileValue(p: LeadProfile, key: keyof LeadProfile): string | null {
  switch (key) {
    case "language":
      return LANGUAGE[p.language] ?? p.language;
    case "intent":
      return p.intent === "unknown" ? null : p.intent === "rent" ? "Rent" : "Buy";
    case "buyerType":
      return p.buyerType === "unknown" ? null : p.buyerType === "investor" ? "Investor" : "Living in it";
    case "financing":
      return p.financing === "unknown" ? null : `${p.financing === "cash" ? "Cash" : "Mortgage"}${p.mortgagePreApproved ? ", pre-approved" : ""}`;
    case "bedroomsMin": {
      const { bedroomsMin: a, bedroomsMax: b } = p;
      if (a === null && b === null) return null;
      const one = (n: number) => (n === 0 ? "Studio" : String(n));
      return a !== null && b !== null && a !== b ? `${one(a)} to ${one(b)}` : one((a ?? b) as number);
    }
    case "budgetMaxAed": {
      if (p.budgetMaxAed === null) return null;
      const range = p.budgetMinAed !== null ? `${aed(p.budgetMinAed)} to ${aed(p.budgetMaxAed)}` : aed(p.budgetMaxAed);
      const lead = p.budgetIsApproximate ? "About " : p.budgetMinAed !== null ? "" : "Up to ";
      return `${lead}${range}${p.intent === "rent" ? " / yr" : ""}`;
    }
    case "moveIn":
      return p.moveIn ? shortDate(p.moveIn) : null;
    case "petsAllowed":
      return p.petsAllowed === null ? null : p.petsAllowed ? "Has pets" : "No pets";
    case "furnished":
      return p.furnished === null ? null : p.furnished ? "Furnished" : "Unfurnished";
    case "chequesPreferred":
      return p.chequesPreferred === null ? null : `${p.chequesPreferred}`;
    default: {
      const v = p[key];
      if (key === "propertyTypes" && Array.isArray(v)) return v.length ? v.map((t) => capitalize(String(t))).join(", ") : null;
      if (Array.isArray(v)) return v.length ? capitalize(v.join(", ")) : null;
      return v === null || v === undefined || v === "" ? null : String(v);
    }
  }
}

/** Known fields first (with the "new" highlight), then one muted line for everything still unknown. */
function ProfileTab({ c, action, holdFlash }: { c: ConversationDetail; action: ConsoleDraft["action"] | null; holdFlash: boolean }) {
  const changed = new Set<string>(c.profileChanged);
  if (changed.has("bedroomsMax")) changed.add("bedroomsMin");
  if (changed.has("budgetMinAed") || changed.has("budgetIsApproximate")) changed.add("budgetMaxAed");
  if (changed.has("mortgagePreApproved")) changed.add("financing");
  const fields = FIELDS_FOR[c.profile.intent].map((k) => ({ k, v: profileValue(c.profile, k) }));
  const known = fields.filter((f) => f.v !== null);
  const unknown = fields.filter((f) => f.v === null);
  return (
    <div className="p-4">
      <dl className="divide-y divide-zinc-100">
        {known.map(({ k, v }) => {
          const flash = changed.has(k);
          return (
            <div key={k} className={cx("-mx-2 grid grid-cols-[110px_1fr] gap-3 rounded-md px-2 py-2", flash && (holdFlash ? "bg-teal-50" : "animate-field-flash"))}>
              <dt className="text-xs text-zinc-500">{FIELD_LABEL[k]}</dt>
              <dd dir="auto" className={cx("text-[13px] text-zinc-900", v && isArabic(v) && "font-arabic")}>
                {v}
                {flash && <span className="ms-1.5 text-[10px] font-semibold uppercase tracking-wide text-teal-700">new</span>}
              </dd>
            </div>
          );
        })}
      </dl>
      {unknown.length > 0 && (
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          Not known yet: {unknown.map(({ k }) => (FIELD_LABEL[k] ?? k).toLowerCase()).join(", ")}
        </p>
      )}
      {action !== "handoff" && (
        <div className="mt-4 rounded-lg bg-zinc-50 px-3 py-2.5">
          <SectionLabel>Still to ask</SectionLabel>
          <p className="mt-1 text-[13px] text-zinc-700">{c.missingFields.length === 0 ? "Nothing. The profile is complete for a recommendation." : c.missingFields.map((f) => MISSING_LABEL[f] ?? f).join(", ")}</p>
        </div>
      )}
    </div>
  );
}

// ---------- Listings ----------

function ListingsTab({ draft, highlight }: { draft: ConsoleDraft | null; highlight: string | null }) {
  if (!draft || draft.listings.length === 0) {
    return <Empty>No listings were searched this turn.</Empty>;
  }
  return (
    <div className="flex flex-col gap-3 p-4">
      {draft.notes.map((n) => (
        <div key={n} className="rounded-md bg-amber-50/70 px-3 py-2 text-xs text-warning-ink">
          {n}
        </div>
      ))}
      {draft.listings.map((l) => (
        <ListingCardView key={l.id} l={l} cited={draft.citedListingIds.includes(l.id)} highlight={highlight === l.id} />
      ))}
      {draft.search && (
        <p className="px-1 text-[11px] leading-relaxed text-zinc-500">
          {draft.search.ranking === "semantic"
            ? "Ranked by price band, soft-query match (voyage-4), move-in date and price."
            : `Ranked by price band, move-in date and price.${draft.search.rankingNote ? ` ${draft.search.rankingNote}.` : ""}`}{" "}
          Hard filters (purpose, area, bedrooms, budget) are never relaxed.
        </p>
      )}
    </div>
  );
}

function ListingCardView({ l, cited, highlight }: { l: ListingCard; cited: boolean; highlight: boolean }) {
  const beds = l.bedrooms === 0 ? "Studio" : `${l.bedrooms} bed`;
  const facts = [
    `${beds} ${l.propertyType}`,
    `${l.sizeSqft.toLocaleString("en-US")} sqft`,
    l.furnished ? "Furnished" : "Unfurnished",
    l.view ? `${l.view} view` : null,
    l.petsAllowed ? "Pets ok" : null,
    l.nearMetro ? "Near metro" : null,
  ].filter(Boolean);
  return (
    <article className={cx("rounded-lg border p-3 transition-colors", highlight ? "border-teal-700/50 ring-4 ring-teal-700/10" : "border-zinc-200")}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold">{l.reference}</span>
        {cited ? <Status tone="accent">Cited in draft</Status> : <span className="text-[11px] text-zinc-400">Considered</span>}
      </div>
      <div className="mt-0.5 text-xs text-zinc-500">
        {l.building}, {l.community}
      </div>
      <div className="mt-2 flex items-baseline justify-between">
        <span className="tnum text-[15px] font-semibold">{aed(l.priceAed)}</span>
        <span className="text-xs text-zinc-500">
          {l.purpose === "rent" ? "per year" : "sale"}
          {l.cheques ? ` · ${l.cheques} cheque${l.cheques > 1 ? "s" : ""}` : ""}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {facts.map((f) => (
          <Pill key={f as string}>{f}</Pill>
        ))}
      </div>
      <div className="mt-2 text-[11px] text-zinc-500">
        {l.completionStatus === "off_plan" ? `Off-plan, handover ${l.handoverQuarter?.replace(/^(\d{4})-(Q\d)$/, "$2 $1")}` : l.availableFrom ? `Available ${shortDate(l.availableFrom)}` : "Ready"}
      </div>
    </article>
  );
}

// ---------- CRM ----------

function CrmTab({ c, crm: live, onRetry, now }: { c: ConversationDetail; crm: Props["crm"]; onRetry: () => void; now: number }) {
  const crm = live.view;
  const header =
    c.crm.state === "synced" ? (
      <Status tone="good">
        Synced {c.crm.syncedAt ? `${relative(c.crm.syncedAt, now)} ago` : ""} · contact {c.crm.contactId}
      </Status>
    ) : c.crm.state === "failed" ? (
      <Status tone="critical">Sync failed</Status>
    ) : (
      <Status tone="neutral">Not synced yet</Status>
    );
  const contact = crm?.contact ?? null;
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        {header}
        {c.crm.state !== "never" && (
          <Button size="sm" onClick={onRetry} title={c.crm.state === "failed" ? "Try the sync again" : "Write the current profile to the CRM again"}>
            <Refresh className="size-3.5" />
            {c.crm.state === "failed" ? "Retry" : "Sync again"}
          </Button>
        )}
      </div>
      {live.loading && !crm && <p className="text-xs text-zinc-400">Reading the CRM record</p>}
      {live.error && <p className="rounded-md bg-red-50/60 px-3 py-2 text-xs text-critical">{live.error}</p>}
      {c.crm.state === "failed" && <p className="rounded-md bg-red-50/60 px-3 py-2 font-mono text-[11px] text-critical">{c.crm.error}</p>}
      {c.crm.state === "never" && <p className="text-[13px] text-zinc-600">The lead is written to the agency CRM when you approve a reply. Existing contacts are found by phone number and updated, never duplicated.</p>}

      {contact && (
        <>
          <section>
            <SectionLabel className="mb-1.5">As Lead Copilot reads it</SectionLabel>
            <dl className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 px-3">
              {[
                ["Name", contact.fullName + (contact.alternateNames.length ? ` (also ${contact.alternateNames.join(", ")})` : "")],
                ["Phone", contact.phoneE164 ? phone(contact.phoneE164) : null],
                ["Status", `${capitalize(contact.status.replace("_", " "))} (raw "${contact.rawStatus ?? ""}")`],
                ["Budget", contact.budgetAed !== null ? aed(contact.budgetAed) : null],
                ["Bedrooms", contact.bedrooms !== null ? String(contact.bedrooms) : null],
                ["Areas", contact.communities.join(", ") || null],
                ["Duplicates", contact.duplicateIds.join(", ") || "None"],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-[90px_1fr] gap-3 py-1.5">
                  <dt className="text-xs text-zinc-500">{k}</dt>
                  <dd dir="auto" className={cx("text-[13px]", !v && "text-zinc-400", v && isArabic(v) && "font-arabic")}>
                    {v ?? "Not known"}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section>
            <SectionLabel className="mb-1.5">As stored in the CRM {contact.raw.length > 1 ? `(${contact.raw.length} records)` : ""}</SectionLabel>
            {contact.raw.map((r, i) => (
              <pre key={i} dir="ltr" className="mb-2 overflow-x-auto rounded-lg bg-zinc-900 p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
                {JSON.stringify(r, null, 2)}
              </pre>
            ))}
          </section>
          {crm && crm.notes.length > 0 && (
            <section>
              <SectionLabel className="mb-1.5">Notes written by Lead Copilot</SectionLabel>
              {crm.notes.map((n, i) => (
                <div key={i} className="rounded-lg border border-zinc-200 p-3">
                  <p className="whitespace-pre-line text-xs leading-relaxed text-zinc-700">{n.text.replace(/\n*\[lead-copilot:[^\]]+\]\s*$/, "")}</p>
                  <p className="mt-1.5 text-[11px] text-zinc-400">{n.createdOn} · added once, only when the summary changes</p>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ---------- Run ----------

function RunTab({ c, draft }: { c: ConversationDetail; draft: ConsoleDraft | null }) {
  const runs = c.latestRuns;
  if (runs.length === 0) return <Empty>No model calls yet.</Empty>;
  const total = runs.reduce((n, r) => n + r.costUsd, 0);
  return (
    <div className="p-4">
      <div className="mb-3 grid grid-cols-3 gap-2">
        <Mini label="Cost" value={usd(total)} />
        <Mini label="To draft" value={draft?.timeToDraftMs ? seconds(draft.timeToDraftMs) : "-"} />
        <Mini label="Calls" value={String(runs.length)} />
      </div>
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-zinc-200 text-[11px] text-zinc-500">
            <th className="py-1.5 font-medium">Step</th>
            <th className="py-1.5 font-medium">Model</th>
            <th className="py-1.5 text-right font-medium">Tokens</th>
            <th className="py-1.5 text-right font-medium">Cost</th>
            <th className="py-1.5 text-right font-medium">Time</th>
          </tr>
        </thead>
        <tbody className="tnum">
          {runs.map((r, i) => (
            <tr key={i} className="border-b border-zinc-100">
              <td className="py-2">
                <span className="font-medium">{r.step}</span>
                {r.outcome !== "ok" && <span className={cx("ml-1.5 text-[10px] font-semibold uppercase", r.outcome === "error" ? "text-critical" : "text-warning-ink")}>{r.outcome.replace("_", " ")}</span>}
              </td>
              <td className="py-2 text-zinc-600">{r.model.replace("claude-", "")}</td>
              <td className="py-2 text-right text-zinc-600">
                {r.inputTokens.toLocaleString("en-US")}
                {r.outputTokens ? ` / ${r.outputTokens.toLocaleString("en-US")}` : ""}
              </td>
              <td className="py-2 text-right">{usd(r.costUsd)}</td>
              <td className="py-2 text-right">{seconds(r.latencyMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
        Prompts {[...new Set(runs.map((r) => r.promptVersion))].join(", ")}. Tokens are input / output. Costs at list price.
      </p>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 px-3 py-2">
      <div className="text-[11px] text-zinc-500">{label}</div>
      <div className="mt-0.5 text-[15px] font-semibold">{value}</div>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="p-6 text-center text-[13px] text-zinc-500">{children}</div>;
}
