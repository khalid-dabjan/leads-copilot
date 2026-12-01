import type { ConsoleDraft, ConversationDetail } from "@lead-copilot/shared";
import { useEffect, useRef } from "react";
import { clock, isArabic, phone, relative } from "../lib/format.js";
import { MessageText } from "../components/MessageText.js";
import { Pill, Status, cx } from "../components/ui.js";
import { DiffView } from "./DiffView.js";

/** The conversation as the agent sees it: lead on the left, what we sent on the right. */
export function Thread({ conversation, now, footer, expandDiffFor }: { conversation: ConversationDetail; now: number; footer: React.ReactNode; expandDiffFor: string | null }) {
  const end = useRef<HTMLDivElement>(null);
  // Block body on purpose: scrollIntoView returns a Promise in current Chrome, and an effect may only return a cleanup function.
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "end" });
  }, [conversation.id, conversation.messages.length]);
  const draftsById = new Map(conversation.drafts.map((d) => [d.id, d]));

  return (
    <section className="flex h-full min-w-0 flex-col bg-white">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-zinc-200 px-5">
        <span dir="auto" className={cx("text-[14px] font-semibold", isArabic(conversation.leadName ?? "") && "font-arabic")}>
          {conversation.leadName ?? "Unknown lead"}
        </span>
        <span className="tnum text-xs text-zinc-500">{phone(conversation.leadPhone)}</span>
        <Pill className="uppercase">{conversation.language}</Pill>
        <span className="ml-auto">
          <CrmBadge c={conversation} now={now} />
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <div className="mx-auto flex max-w-[680px] flex-col gap-3">
          <div className="text-center text-[11px] font-medium text-zinc-400">Today</div>
          {conversation.messages.map((m) => {
            const out = m.direction === "outbound";
            const d = m.draftId ? draftsById.get(m.draftId) : undefined;
            const ar = isArabic(m.body);
            return (
              <div key={m.id} className={cx("flex flex-col animate-fade-in", out ? "items-end" : "items-start")}>
                <div
                  className={cx(
                    "max-w-[78%] rounded-2xl px-3.5 py-2 text-[14px] leading-relaxed",
                    out ? "rounded-br-md bg-zinc-100 text-zinc-900" : "rounded-bl-md border border-zinc-200 bg-white text-zinc-900",
                    ar && "font-arabic text-[15px] leading-loose",
                  )}
                >
                  <MessageText text={m.body} />
                </div>
                <div className="tnum mt-1 flex items-center gap-2 px-1 text-[11px] text-zinc-400">
                  {clock(m.at)}
                  {d && <SentVia d={d} />}
                </div>
                {d?.status === "edited" && d.editDiff && expandDiffFor === d.id && (
                  <div className="mt-2 w-[78%]">
                    <DiffView parts={d.editDiff} ratio={d.editRatio} />
                  </div>
                )}
              </div>
            );
          })}
          <div ref={end} />
        </div>
      </div>

      {/* The draft never takes more than 60% of the thread: its body scrolls, header and actions stay put. */}
      <div className="flex max-h-[60%] min-h-0 shrink-0 flex-col border-t border-zinc-200 bg-zinc-50/50 px-5 py-4">
        <div className="mx-auto flex min-h-0 w-full max-w-[680px] flex-col">{footer}</div>
      </div>
    </section>
  );
}

function SentVia({ d }: { d: ConsoleDraft }) {
  if (d.status === "edited") return <span>sent after edit</span>;
  if (d.status === "approved") return <span>approved draft</span>;
  return null;
}

function CrmBadge({ c, now }: { c: ConversationDetail; now: number }) {
  if (c.crm.state === "synced") return <Status tone="good">CRM synced {c.crm.syncedAt ? relative(c.crm.syncedAt, now) : ""} ago</Status>;
  if (c.crm.state === "failed") return <Status tone="critical">CRM sync failed</Status>;
  return <Status tone="neutral">Not in CRM yet</Status>;
}

/** What the footer shows when nothing is waiting for the agent. */
export function IdleFooter({ conversation, now }: { conversation: ConversationDetail; now: number }) {
  const last = conversation.drafts.at(-1);
  if (conversation.attention === "closed")
    return (
      <div className="flex items-center justify-between rounded-xl border border-dashed border-zinc-300 px-4 py-3 text-[13px] text-zinc-600">
        <span>Closed: {conversation.attentionReason ?? "no reply needed"}. Nothing was sent.</span>
      </div>
    );
  return (
    <div className="flex items-center justify-between rounded-xl border border-dashed border-zinc-300 px-4 py-3 text-[13px] text-zinc-600">
      <span>Waiting on the lead. {last?.decidedAt ? `Last reply sent ${relative(last.decidedAt, now)} ago.` : ""}</span>
      <span className="text-xs text-zinc-400">A new draft appears here when they reply.</span>
    </div>
  );
}
