import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { MOCK_CRM } from "../mock/fixture.js";
import { mockEditWarnings, useStore } from "../mock/store.js";
import { useShortcuts } from "../lib/shortcuts.js";
import { ConversationList, orderConversations } from "./ConversationList.js";
import { DraftCard } from "./DraftCard.js";
import { PhonePanel } from "./PhonePanel.js";
import { SidePanel, type SideTab } from "./SidePanel.js";
import { IdleFooter, Thread } from "./Thread.js";

/**
 * The agent workspace. State that matters for review lives in the URL
 * (?c=<conversation>&tab=<profile|listings|crm|run>&edit=1&phone=0&flash=hold), so every state can be
 * linked and screenshotted.
 */
export function Workspace() {
  const { conversations, now, approve, edit, reject, sendAsLead } = useStore();
  const [params, setParams] = useSearchParams();
  const ordered = useMemo(() => orderConversations(conversations), [conversations]);

  const selectedId = params.get("c") ?? ordered[0]?.id ?? null;
  const conversation = conversations.find((c) => c.id === selectedId) ?? null;
  const tab = (params.get("tab") as SideTab | null) ?? "profile";
  // ?edit=demo (mock only): edit mode with one price changed, to show the guardrail warning state.
  const demoEdit = params.get("edit") === "demo";
  const editing = params.get("edit") === "1" || demoEdit;
  const phoneCollapsed = params.get("phone") === "0";
  const holdFlash = params.get("flash") === "hold";
  const [highlightListing, setHighlightListing] = useState<string | null>(null);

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
        a: () => conversation && pending && pending.body !== null && !editing && approve(conversation.id, pending.id),
        e: () => pending && set({ edit: "1" }),
        r: () => conversation && pending && !editing && reject(conversation.id, pending.id),
        j: () => move(1),
        k: () => move(-1),
        Escape: () => editing && set({ edit: null }),
      }),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [conversation, pending, editing, ordered, selectedId],
    ),
  );

  return (
    <div className="flex h-full min-h-0">
      <PhonePanel conversation={conversation} collapsed={phoneCollapsed} onToggle={() => set({ phone: phoneCollapsed ? null : "0" })} onSend={(b) => conversation && sendAsLead(conversation.id, b)} />
      <div className="w-[272px] shrink-0">
        <ConversationList conversations={conversations} selectedId={selectedId} onSelect={(id) => set({ c: id, edit: null })} now={now} />
      </div>
      <div className="min-w-0 flex-1">
        {conversation ? (
          <Thread
            conversation={conversation}
            now={now}
            expandDiffFor={lastEdited?.id ?? null}
            footer={
              pending ? (
                <DraftCard
                  conversation={conversation}
                  draft={pending}
                  editing={editing}
                  onEdit={() => set({ edit: "1" })}
                  onCancelEdit={() => set({ edit: null })}
                  onApprove={() => approve(conversation.id, pending.id)}
                  onSend={(body) => {
                    edit(conversation.id, pending.id, body);
                    set({ edit: null });
                  }}
                  onReject={() => reject(conversation.id, pending.id)}
                  onOpenListing={(id) => {
                    setHighlightListing(id);
                    set({ tab: "listings" });
                  }}
                  editWarnings={(t) => mockEditWarnings(t, pending.listings, pending.citedListingIds)}
                  initialText={demoEdit ? (pending.body ?? "").replace("AED 227,000", "AED 225,000") : undefined}
                />
              ) : (
                <IdleFooter conversation={conversation} now={now} />
              )
            }
          />
        ) : (
          <div className="flex h-full items-center justify-center text-zinc-500">No conversation selected</div>
        )}
      </div>
      {conversation && (
        <SidePanel
          conversation={conversation}
          draft={latestDraft}
          crm={MOCK_CRM[conversation.id] ?? null}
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
