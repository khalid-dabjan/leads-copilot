import { ConversationDetail, ConversationSummary, CrmView, GuardrailIssue, RunsSummary } from "@lead-copilot/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { api, whatsappPayload } from "./client.js";
import type { DashboardData, WorkspaceData } from "./types.js";

/** A clock for relative times ("2m"), ticking every 30 s. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const Ok = z.unknown();

export function useApiWorkspace(selectedId: string | null, opts: { crmTab: boolean }): WorkspaceData {
  const qc = useQueryClient();
  const now = useNow();
  const list = useQuery({ queryKey: ["conversations"], queryFn: () => api("/api/conversations", z.array(ConversationSummary)) });
  const detail = useQuery({
    queryKey: ["conversation", selectedId],
    queryFn: () => api(`/api/conversations/${selectedId}`, ConversationDetail),
    enabled: !!selectedId,
  });
  const synced = detail.data?.crm.state === "synced";
  const crm = useQuery({
    queryKey: ["crm", selectedId],
    queryFn: () => api(`/api/conversations/${selectedId}/crm`, CrmView),
    enabled: !!selectedId && opts.crmTab && synced,
    retry: false,
  });

  const refresh = (conversationId: string) => Promise.all([qc.invalidateQueries({ queryKey: ["conversations"] }), qc.invalidateQueries({ queryKey: ["conversation", conversationId] })]);

  /** Optimistic: the draft leaves the queue at once; the server's answer (and SSE) settle the rest. */
  const decideOptimistically = (conversationId: string, draftId: string, status: "approved" | "edited" | "rejected") =>
    qc.setQueryData<ConversationDetail>(["conversation", conversationId], (old) =>
      old ? { ...old, drafts: old.drafts.map((d) => (d.id === draftId ? { ...d, status } : d)), attention: "waiting" } : old,
    );

  const decide = useMutation({
    mutationFn: async (v: { conversationId: string; draftId: string; kind: "approve" | "reject" | "edit"; body?: string }) => {
      decideOptimistically(v.conversationId, v.draftId, v.kind === "approve" ? "approved" : v.kind === "reject" ? "rejected" : "edited");
      await api(`/api/drafts/${v.draftId}/${v.kind}`, Ok, { method: "POST", body: v.kind === "edit" ? { body: v.body } : {} });
    },
    onSettled: (_d, _e, v) => refresh(v.conversationId),
  });

  const actions = useMemo<WorkspaceData["actions"]>(
    () => ({
      approve: (conversationId, draftId) => decide.mutateAsync({ conversationId, draftId, kind: "approve" }),
      reject: (conversationId, draftId) => decide.mutateAsync({ conversationId, draftId, kind: "reject" }),
      send: (conversationId, draftId, body) => decide.mutateAsync({ conversationId, draftId, kind: "edit", body }),
      check: async (draftId, body) => (await api(`/api/drafts/${draftId}/check`, z.object({ warnings: z.array(GuardrailIssue) }), { method: "POST", body: { body } })).warnings,
      sendAsLead: async (lead, body) => {
        await api("/webhooks/whatsapp", Ok, { method: "POST", body: whatsappPayload(lead.phone, lead.name, body) });
        await qc.invalidateQueries({ queryKey: ["conversations"] });
      },
      retryCrm: async (conversationId) => {
        await api(`/api/conversations/${conversationId}/crm/sync`, Ok, { method: "POST" }).catch(() => undefined);
        await Promise.all([refresh(conversationId), qc.invalidateQueries({ queryKey: ["crm", conversationId] })]);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc],
  );

  return {
    now,
    list: list.data ?? [],
    listState: list.isPending ? "loading" : list.isError ? "error" : "ready",
    detail: detail.data ?? null,
    detailLoading: detail.isPending && !!selectedId,
    crm: { view: crm.data ?? null, loading: crm.isFetching, error: crm.error ? crm.error.message : null },
    actions,
  };
}

export function useApiDashboard(hours = 24): DashboardData {
  const now = useNow();
  const q = useQuery({ queryKey: ["summary", hours], queryFn: () => api(`/api/runs/summary?hours=${hours}`, RunsSummary) });
  // Phone numbers label leads without a name; the list is usually cached already.
  const list = useQuery({ queryKey: ["conversations"], queryFn: () => api("/api/conversations", z.array(ConversationSummary)) });
  const phones = useMemo(() => Object.fromEntries((list.data ?? []).map((c) => [c.id, c.leadPhone])), [list.data]);
  return { now, summary: q.data ?? null, state: q.isPending ? "loading" : q.isError ? "error" : "ready", phones };
}
