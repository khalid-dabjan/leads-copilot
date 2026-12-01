import type { ConversationDetail, ConversationSummary, CrmView, GuardrailIssue, RunsSummary } from "@lead-copilot/shared";

/** What the workspace needs, whatever the source (the API, or the static mock for design work). */
export type WorkspaceData = {
  now: number;
  list: ConversationSummary[];
  listState: "loading" | "ready" | "error";
  detail: ConversationDetail | null;
  detailLoading: boolean;
  crm: { view: CrmView | null; loading: boolean; error: string | null };
  actions: WorkspaceActions;
};

export type WorkspaceActions = {
  approve(conversationId: string, draftId: string): Promise<void>;
  send(conversationId: string, draftId: string, body: string): Promise<void>;
  reject(conversationId: string, draftId: string): Promise<void>;
  /** Guardrail warnings for text being edited (nothing is sent). */
  check(draftId: string, body: string): Promise<GuardrailIssue[]>;
  /** Send a message as the lead, through the WhatsApp-shaped webhook. */
  sendAsLead(lead: { phone: string; name: string | null }, body: string): Promise<void>;
  retryCrm(conversationId: string): Promise<void>;
};

export type DashboardData = { now: number; summary: RunsSummary | null; state: "loading" | "ready" | "error"; phones: Record<string, string> };

export const DATA_SOURCE: "api" | "mock" = import.meta.env["VITE_DATA"] === "mock" ? "mock" : "api";
