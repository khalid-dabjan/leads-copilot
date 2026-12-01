import { useMemo } from "react";
import { MOCK_CRM } from "../mock/fixture.js";
import { mockEditWarnings, useStore } from "../mock/store.js";
import { mockSummary } from "../mock/summary.js";
import type { DashboardData, WorkspaceData } from "./types.js";

/** The static mock behind the same interface (VITE_DATA=mock): design work and screenshots without a stack. */
export function useMockWorkspace(selectedId: string | null): WorkspaceData {
  const s = useStore();
  const detail = s.conversations.find((c) => c.id === selectedId) ?? null;
  const actions = useMemo<WorkspaceData["actions"]>(
    () => ({
      approve: async (cid, did) => s.approve(cid, did),
      reject: async (cid, did) => s.reject(cid, did),
      send: async (cid, did, body) => s.edit(cid, did, body),
      check: async (did, body) => {
        const d = s.conversations.flatMap((c) => c.drafts).find((x) => x.id === did);
        return d ? mockEditWarnings(body, d.listings, d.citedListingIds).map((detail) => ({ code: "number_not_in_listings" as const, detail })) : [];
      },
      sendAsLead: async (lead, body) => {
        const c = s.conversations.find((x) => x.leadPhone === lead.phone);
        if (c) s.sendAsLead(c.id, body);
      },
      retryCrm: async () => {},
    }),
    [s],
  );
  return {
    now: s.now,
    list: s.conversations,
    listState: "ready",
    detail,
    detailLoading: false,
    crm: { view: detail ? (MOCK_CRM[detail.id] ?? null) : null, loading: false, error: null },
    actions,
  };
}

export function useMockDashboard(): DashboardData {
  const s = useStore();
  return { now: s.now, summary: mockSummary(s.conversations), state: "ready", phones: Object.fromEntries(s.conversations.map((c) => [c.id, c.leadPhone])) };
}
