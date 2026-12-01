import type { Attention, ConversationSummary } from "@lead-copilot/shared";
import { ATTENTION_ORDER, orderConversations } from "../lib/attention.js";
import { isArabic, phone, REASON_LABEL, relative } from "../lib/format.js";
import { Avatar, cx, Dot, type Tone } from "../components/ui.js";
const GROUP_LABEL: Record<Attention, string> = { needs_review: "Needs review", handoff: "Needs a human", waiting: "Waiting on lead", closed: "Closed" };
const TONE: Record<Attention, Tone> = { needs_review: "accent", handoff: "warning", waiting: "neutral", closed: "neutral" };

export function ConversationList({
  conversations,
  selectedId,
  onSelect,
  now,
  state = "ready",
}: {
  conversations: ConversationSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  now: number;
  state?: "loading" | "ready" | "error";
}) {
  return (
    <nav aria-label="Conversations" className="flex h-full flex-col overflow-y-auto border-r border-zinc-200 bg-zinc-50/60">
      <div className="flex h-12 shrink-0 items-center justify-between px-4">
        <h2 className="text-[13px] font-semibold">Conversations</h2>
        <span className="tnum text-xs text-zinc-500">{conversations.length}</span>
      </div>
      {state === "loading" && <p className="px-4 py-2 text-xs text-zinc-400">Loading conversations</p>}
      {state === "error" && <p className="px-4 py-2 text-xs text-critical">Could not load conversations. Is the API running?</p>}
      {state === "ready" && conversations.length === 0 && <p className="px-4 py-2 text-xs leading-relaxed text-zinc-500">No conversations yet. Send a message from the lead phone to start one.</p>}
      {ATTENTION_ORDER.map((a) => {
        const group = orderConversations(conversations).filter((c) => c.attention === a);
        if (group.length === 0) return null;
        return (
          <section key={a} className="pb-2">
            <div className="flex items-center gap-2 px-4 pb-1 pt-2">
              <Dot tone={TONE[a]} />
              <span className="text-[11px] font-medium uppercase tracking-wide text-zinc-500">{GROUP_LABEL[a]}</span>
              <span className="tnum text-[11px] text-zinc-400">{group.length}</span>
            </div>
            <ul>
              {group.map((c) => {
                const selected = c.id === selectedId;
                const preview = c.lastMessage.body.split("\n")[0] ?? "";
                return (
                  <li key={c.id}>
                    <button
                      onClick={() => onSelect(c.id)}
                      aria-current={selected}
                      className={cx(
                        "relative flex w-full gap-3 px-4 py-2.5 text-left transition-colors",
                        selected ? "bg-white shadow-[inset_0_0_0_1px_rgb(228_228_231)]" : "hover:bg-white/70",
                      )}
                    >
                      {selected && <span className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-teal-700" />}
                      <Avatar name={c.leadName} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span dir="auto" className={cx("truncate text-[13px] font-medium", isArabic(c.leadName ?? "") && "font-arabic")}>
                            {c.leadName ?? phone(c.leadPhone)}
                          </span>
                          <span className="tnum shrink-0 text-[11px] text-zinc-400">{c.turnRunning ? <span className="text-teal-700">drafting</span> : relative(c.lastMessage.at, now)}</span>
                        </span>
                        <span dir="auto" className="mt-0.5 block truncate text-xs text-zinc-500">
                          {c.lastMessage.direction === "outbound" && <span className="text-zinc-400">You: </span>}
                          {preview}
                        </span>
                        {c.attention === "handoff" && c.attentionReason && (
                          <span className="mt-1 inline-block rounded bg-amber-50 px-1.5 py-px text-[11px] font-medium text-warning-ink">{REASON_LABEL[c.attentionReason] ?? c.attentionReason}</span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}
