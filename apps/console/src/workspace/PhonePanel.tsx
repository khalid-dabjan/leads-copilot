import type { ConversationDetail } from "@lead-copilot/shared";
import { useState } from "react";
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
export function PhonePanel({ conversation, collapsed, onToggle, onSend }: { conversation: ConversationDetail | null; collapsed: boolean; onToggle: () => void; onSend: (body: string) => void }) {
  const [text, setText] = useState("");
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
                <span className="block text-[10px] text-zinc-500">as {conversation ? (conversation.leadName ?? phone(conversation.leadPhone)) : "a new lead"}</span>
              </span>
            </div>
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
              {conversation?.turnRunning && <div className="px-1 text-[11px] text-zinc-400">Dune &amp; Co. is typing</div>}
            </div>
            <form
              className="flex shrink-0 items-center gap-1.5 border-t border-zinc-200 bg-white p-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) {
                  onSend(text.trim());
                  setText("");
                }
              }}
            >
              <input
                dir="auto"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Message as the lead"
                className="h-8 min-w-0 flex-1 rounded-full border border-zinc-200 bg-zinc-50 px-3 text-xs outline-none placeholder:text-zinc-400 focus:border-teal-700"
              />
              <button type="submit" className="flex size-8 items-center justify-center rounded-full bg-teal-700 text-white hover:bg-teal-800" title="Send as lead">
                <Send className="size-3.5" />
              </button>
            </form>
          </div>
        </div>
        <div className="mt-2 text-center text-[11px] text-zinc-500">{conversation ? phone(conversation.leadPhone) : "Pick a lead or start a new one"}</div>
      </div>
    </aside>
  );
}
