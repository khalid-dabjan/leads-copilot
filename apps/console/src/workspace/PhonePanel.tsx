import type { ConversationDetail } from "@lead-copilot/shared";
import { useState } from "react";
import { E164, PRESET_LEADS } from "../lib/attention.js";
import { clock, isArabic, phone } from "../lib/format.js";
import { ChevronLeft, Phone, Send } from "../components/icons.js";
import { cx } from "../components/ui.js";
import { isMostlyArabic, isolateLatinRuns, lineDirection } from "@lead-copilot/shared";

/** The lead sees the text exactly as sent (no list formatting), one line per block, each dir="auto". */
function RawText({ text }: { text: string }) {
  return (
    <>
      {isolateLatinRuns(text)
        .split("\n")
        .map((l, i) => (
          <span key={i} dir={lineDirection(l, isMostlyArabic(text) ? "rtl" : "ltr")} className="block">
            {l === "" ? "\u00a0" : l}
          </span>
        ))}
    </>
  );
}

/**
 * The lead's side, docked next to the agent workspace so one frame shows a message going in and a
 * reply coming out. A neutral device, not any messaging app's look: only the payload shape is
 * WhatsApp's (D7). Only messages that reached the lead appear here: drafts never do.
 */
type Props = {
  conversation: ConversationDetail | null;
  collapsed: boolean;
  /** Writing as a lead who has no conversation yet (?c=new). */
  newLead: boolean;
  /** A first message was sent as a new lead and its conversation has not arrived yet. */
  waiting: boolean;
  onToggle: () => void;
  onNewLead: () => void;
  onSend: (body: string) => void;
  onStartLead: (lead: { phone: string; name: string | null }, body: string) => void;
};

export function PhonePanel({ conversation, collapsed, newLead, waiting, onToggle, onNewLead, onSend, onStartLead }: Props) {
  const [text, setText] = useState("");
  const [lead, setLead] = useState({ name: "", phone: "" });
  const phoneOk = E164.test(lead.phone.replace(/[\s-]/g, ""));
  const canSend = text.trim() !== "" && (!newLead || phoneOk) && !waiting;
  if (collapsed) {
    return (
      <aside className="flex h-full w-12 flex-col items-center border-r border-zinc-200 bg-white pt-3">
        <button onClick={onToggle} className="flex size-8 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100" title="Show lead phone">
          <Phone />
        </button>
      </aside>
    );
  }
  return (
    <aside aria-label="Lead phone" className="flex h-full w-[300px] shrink-0 flex-col border-r border-zinc-200 bg-zinc-100/70">
      <div className="flex h-12 shrink-0 items-center justify-between px-4">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <Phone className="size-4 text-zinc-500" />
          Lead phone
        </div>
        <button onClick={onNewLead} disabled={newLead} className="ml-auto mr-1 rounded-md px-2 py-1 text-xs font-medium text-teal-800 hover:bg-zinc-200/70 disabled:text-zinc-400 disabled:hover:bg-transparent">
          New lead
        </button>
        <button onClick={onToggle} className="flex size-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-200/70" title="Hide lead phone">
          <ChevronLeft />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-4">
        {/* device */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[28px] border border-zinc-300 bg-white p-1.5 shadow-sm">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[22px] bg-zinc-50">
            <div className="flex shrink-0 items-center gap-2 border-b border-zinc-200 bg-white px-3 py-2.5">
              <span className="flex size-7 items-center justify-center rounded-full bg-zinc-900 text-[10px] font-semibold text-white">D&amp;C</span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold">Dune &amp; Co. Properties</span>
                <span className="block text-[10px] text-zinc-500">as {conversation ? (conversation.leadName ?? phone(conversation.leadPhone)) : lead.name || "a new lead"}</span>
              </span>
            </div>
            {newLead && (
              <div className="shrink-0 border-b border-zinc-200 bg-white px-3 py-2.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    dir="auto"
                    aria-label="Lead name"
                    placeholder="Name (optional)"
                    value={lead.name}
                    onChange={(e) => setLead({ ...lead, name: e.target.value })}
                    className="h-7 min-w-0 rounded-md border border-zinc-200 px-2 text-xs outline-none focus:border-teal-700"
                  />
                  <input
                    aria-label="Lead phone number"
                    placeholder="+971 50 123 4567"
                    value={lead.phone}
                    onChange={(e) => setLead({ ...lead, phone: e.target.value })}
                    className={cx("tnum h-7 min-w-0 rounded-md border px-2 text-xs outline-none focus:border-teal-700", lead.phone && !phoneOk ? "border-red-300" : "border-zinc-200")}
                  />
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {PRESET_LEADS.map((p) => (
                    <button
                      key={p.phone}
                      title={p.hint}
                      aria-label={`${p.name}: ${p.hint}`}
                      onClick={() => setLead({ name: p.name, phone: p.phone })}
                      className={cx("rounded-full border px-2 py-0.5 text-[11px]", lead.phone === p.phone ? "border-teal-700 bg-teal-50 text-teal-800" : "border-zinc-200 text-zinc-600 hover:bg-zinc-50", isArabic(p.name) && "font-arabic")}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-[10px] leading-snug text-zinc-400">Synthetic leads only. Sent as a WhatsApp webhook payload.</p>
              </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-2.5 py-3">
              {conversation?.messages.map((m) => {
                const mine = m.direction === "inbound";
                const ar = isArabic(m.body);
                return (
                  <div key={m.id} className={cx("flex", mine ? "justify-end" : "justify-start")}>
                    <div
                      className={cx(
                        "max-w-[85%] rounded-2xl px-3 py-1.5 text-[12px] leading-snug",
                        mine ? "rounded-br-md bg-zinc-800 text-white" : "rounded-bl-md border border-zinc-200 bg-white text-zinc-800",
                        ar && "font-arabic text-[13px]",
                      )}
                    >
                      <RawText text={m.body} />
                      <span className="tnum mt-0.5 block text-right text-[9px] opacity-50">{clock(m.at)}</span>
                    </div>
                  </div>
                );
              })}
              {(conversation?.turnRunning || waiting) && <div className="px-1 text-[11px] text-zinc-400">Dune &amp; Co. is typing</div>}
            </div>
            <form
              className="flex shrink-0 items-center gap-1.5 border-t border-zinc-200 bg-white p-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!canSend) return;
                if (newLead) onStartLead({ phone: lead.phone.replace(/[\s-]/g, ""), name: lead.name.trim() || null }, text.trim());
                else onSend(text.trim());
                setText("");
              }}
            >
              <input
                dir="auto"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Message as the lead"
                className="h-8 min-w-0 flex-1 rounded-full border border-zinc-200 bg-zinc-50 px-3 text-xs outline-none placeholder:text-zinc-400 focus:border-teal-700"
              />
              <button type="submit" disabled={!canSend} className="flex size-8 items-center justify-center rounded-full bg-teal-700 text-white hover:bg-teal-800 disabled:bg-zinc-300" title="Send as lead">
                <Send className="size-3.5" />
              </button>
            </form>
          </div>
        </div>
        <div className="mt-2 text-center text-[11px] text-zinc-500">{conversation ? phone(conversation.leadPhone) : newLead ? (phoneOk ? phone(lead.phone.replace(/[\s-]/g, "")) : "Enter a phone number with country code") : "Pick a conversation or start a new lead"}</div>
      </div>
    </aside>
  );
}
