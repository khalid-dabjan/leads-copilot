import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useWorkspaceData } from "../data/index.js";
import { orderConversations } from "../lib/attention.js";
import { useShortcuts } from "../lib/shortcuts.js";
import { ConversationList } from "./ConversationList.js";
import { DraftCard } from "./DraftCard.js";
import { PhonePanel } from "./PhonePanel.js";
import { SidePanel, type SideTab } from "./SidePanel.js";
import { IdleFooter, Thread } from "./Thread.js";

/**
 * The agent workspace. State that matters for review lives in the URL
 * (?c=<conversation|new>&tab=<profile|listings|crm|run>&edit=1&phone=0&flash=hold), so every state can be
 * linked and screenshotted. Data comes from the API (live over SSE) or, with VITE_DATA=mock, the static mock.
 */
export function Workspace() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as SideTab | null) ?? "profile";
  const rawSelected = params.get("c");
  const data = useWorkspaceData(rawSelected && rawSelected !== "new" ? rawSelected : null, { crmTab: tab === "crm" });
  const ordered = useMemo(() => orderConversations(data.list), [data.list]);
  const newLead = rawSelected === "new";
  const selectedId = newLead ? null : rawSelected;
  const conversation = data.detail;
  const { actions, now, crm } = data;

  // ?edit=demo (mock only): edit mode with one price changed, to show the guardrail warning state.
  const demoEdit = params.get("edit") === "demo";
  const editing = params.get("edit") === "1" || demoEdit;
  const phoneCollapsed = params.get("phone") === "0";
  const holdFlash = params.get("flash") === "hold";
  const [highlightListing, setHighlightListing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waitingFor, setWaitingFor] = useState<string | null>(null);

  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  /** Run an action; a failure (409 decided elsewhere, network) shows above the draft for a few seconds. */
  const attempt = (p: Promise<unknown>) => {
    setError(null);
    p.catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(t);
  }, [error]);

  // No conversation in the URL yet: open the first one in attention order.
  useEffect(() => {
    if (rawSelected === null && ordered[0]) set({ c: ordered[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawSelected, ordered]);

  // A message sent as a new lead: open its conversation as soon as the API has it.
  useEffect(() => {
    if (!waitingFor) return;
    const c = data.list.find((x) => x.leadPhone === waitingFor);
    if (c) {
      setWaitingFor(null);
      set({ c: c.id, edit: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingFor, data.list]);

  const pending = conversation?.drafts.findLast((d) => d.status === "pending") ?? null;
  const lastEdited = conversation?.drafts.findLast((d) => d.status === "edited") ?? null;
  const latestDraft = pending ?? conversation?.drafts.at(-1) ?? null;

  const move = (step: 1 | -1) => {
    const i = ordered.findIndex((c) => c.id === selectedId);
    const next = ordered[(i + step + ordered.length) % ordered.length];
    if (next) set({ c: next.id, edit: null });
  };

  useShortcuts(
    useMemo(
      () => ({
        a: () => conversation && pending && pending.body !== null && !editing && attempt(actions.approve(conversation.id, pending.id)),
        e: () => pending && set({ edit: "1" }),
        r: () => conversation && pending && !editing && attempt(actions.reject(conversation.id, pending.id)),
        j: () => move(1),
        k: () => move(-1),
        Escape: () => editing && set({ edit: null }),
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [conversation, pending, editing, ordered, selectedId, actions],
    ),
  );

  const loadingDetail = !conversation && !newLead && (selectedId !== null || data.listState === "loading");

  return (
    <div className="flex h-full min-h-0">
      <PhonePanel
        conversation={newLead ? null : conversation}
        collapsed={phoneCollapsed}
        newLead={newLead}
        onToggle={() => set({ phone: phoneCollapsed ? null : "0" })}
        onNewLead={() => set({ c: "new", edit: null })}
        onSend={(b) => conversation && attempt(actions.sendAsLead({ phone: conversation.leadPhone, name: conversation.leadName }, b))}
        onStartLead={(lead, body) => {
          const known = data.list.find((x) => x.leadPhone === lead.phone);
          if (known) set({ c: known.id });
          else setWaitingFor(lead.phone);
          attempt(actions.sendAsLead(lead, body));
        }}
        waiting={waitingFor !== null}
      />
      <div className="w-[272px] shrink-0">
        <ConversationList conversations={data.list} state={data.listState} selectedId={selectedId} onSelect={(id) => set({ c: id, edit: null })} now={now} />
      </div>
      <div className="min-w-0 flex-1">
        {conversation ? (
          <Thread
            conversation={conversation}
            now={now}
            expandDiffFor={lastEdited?.id ?? null}
            footer={
              <>
                {error && <div className="mb-2 rounded-md border border-red-100 bg-red-50/70 px-3 py-2 text-xs text-critical">{error}</div>}
                {pending ? (
                  <DraftCard
                    conversation={conversation}
                    draft={pending}
                    editing={editing}
                    onEdit={() => set({ edit: "1" })}
                    onCancelEdit={() => set({ edit: null })}
                    onApprove={() => attempt(actions.approve(conversation.id, pending.id))}
                    onSend={(body) => {
                      attempt(actions.send(conversation.id, pending.id, body));
                      set({ edit: null });
                    }}
                    onReject={() => attempt(actions.reject(conversation.id, pending.id))}
                    onOpenListing={(id) => {
                      setHighlightListing(id);
                      set({ tab: "listings" });
                    }}
                    check={(t) => actions.check(pending.id, t)}
                    initialText={demoEdit ? (pending.body ?? "").replace("AED 227,000", "AED 225,000") : undefined}
                  />
                ) : (
                  <IdleFooter conversation={conversation} now={now} />
                )}
              </>
            }
          />
        ) : (
          <div className="flex h-full items-center justify-center text-[13px] text-zinc-500">
            {newLead ? "Write the lead's first message on the phone. The conversation opens here when it arrives." : loadingDetail ? "Loading" : "No conversation selected"}
          </div>
        )}
      </div>
      {conversation && (
        <SidePanel
          conversation={conversation}
          draft={latestDraft}
          crm={crm}
          onRetryCrm={() => attempt(actions.retryCrm(conversation.id))}
          tab={tab}
          onTab={(t) => set({ tab: t })}
          highlightListing={highlightListing}
          holdFlash={holdFlash}
          now={now}
        />
      )}
    </div>
  );
}
