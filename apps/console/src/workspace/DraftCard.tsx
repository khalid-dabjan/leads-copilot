import type { ConsoleDraft, ConversationDetail, GuardrailIssue } from "@lead-copilot/shared";
import { useEffect, useRef, useState } from "react";
import { ACTION_LABEL, aedShort, isArabic, ISSUE_LABEL, REASON_LABEL, seconds, usd } from "../lib/format.js";
import { Alert, Check, Hand } from "../components/icons.js";
import { MessageText } from "../components/MessageText.js";
import { Button, cx, Kbd, Pill, Status } from "../components/ui.js";

type Props = {
  conversation: ConversationDetail;
  draft: ConsoleDraft;
  editing: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onApprove: () => void;
  onSend: (body: string) => void;
  onReject: () => void;
  onOpenListing: (id: string) => void;
  /** Guardrail warnings for the text being edited (the API runs validateDraft; nothing is sent). */
  check: (text: string) => Promise<GuardrailIssue[]>;
  /** Text to start editing from instead of the draft (mock screenshots only). */
  initialText?: string | undefined;
};

/** The pending draft: what the agent proposes to send, why, what it cost, and the three decisions. */
export function DraftCard({ conversation, draft, editing, onEdit, onCancelEdit, onApprove, onSend, onReject, onOpenListing, check, initialText }: Props) {
  const [text, setText] = useState(initialText ?? draft.body ?? "");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setText(initialText ?? draft.body ?? "");
  }, [draft.id, draft.body, initialText]);
  useEffect(() => {
    if (editing) ref.current?.focus();
  }, [editing]);

  const handoff = draft.action === "handoff";
  const noDraft = draft.body === null;
  const warnings = useWarnings(editing || noDraft ? text : "", check);
  const ar = isArabic(draft.body ?? "");
  const cited = draft.listings.filter((l) => draft.citedListingIds.includes(l.id));

  return (
    <div className="flex min-h-0 flex-col animate-fade-in">
      <div className={cx("flex min-h-0 flex-col overflow-hidden rounded-xl border bg-white shadow-sm", handoff ? "border-amber-200" : "border-zinc-200")}>
        {handoff && (
          <div className="flex shrink-0 items-start gap-2 border-b border-amber-100 bg-amber-50/70 px-4 py-2.5 text-[13px] text-warning-ink">
            <Hand className="mt-0.5 size-4 shrink-0" />
            <span>
              <span className="font-semibold">Needs a human: {REASON_LABEL[draft.handoffReason ?? ""] ?? draft.handoffReason}.</span>{" "}
              {noDraft ? "No reply was drafted. Write one yourself." : "The agent drafted a holding message only. Send it, or reply yourself."}
            </span>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Draft</span>
          <Pill>
            {ACTION_LABEL[draft.action]}
            {draft.handoffReason && !handoff ? ` · ${REASON_LABEL[draft.handoffReason]}` : ""}
          </Pill>
          {draft.replyLanguage && <Pill className="uppercase">{draft.replyLanguage}</Pill>}
          {cited.length > 0 && <Pill className="tnum">{cited.length} cited</Pill>}
          <span className="ml-auto tnum text-[11px] text-zinc-400">
            {usd(draft.costUsd)}
            {draft.timeToDraftMs !== null && ` · ${seconds(draft.timeToDraftMs)} to draft`}
          </span>
        </div>

        <div className="min-h-0 overflow-y-auto px-4 pb-3">
          {editing || noDraft ? (
            <textarea
              ref={ref}
              dir="auto"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={Math.min(9, Math.max(4, text.split("\n").length + 1))}
              placeholder="Write the reply to send"
              className={cx(
                "w-full resize-none rounded-lg border border-teal-700/40 bg-white px-3 py-2 text-[14px] leading-relaxed outline-none ring-teal-700/15 focus:ring-4",
                ar && "font-arabic text-[15px]",
              )}
            />
          ) : (
            <MessageText text={draft.body ?? ""} className={cx("text-[14px] leading-relaxed text-zinc-800", ar && "font-arabic text-[15px] leading-loose")} />
          )}

          {warnings.length > 0 && (
            <div className="mt-2 rounded-md border border-red-100 bg-red-50/60 px-3 py-2 text-xs text-critical">
              <div className="flex items-center gap-1.5 font-medium">
                <Alert className="size-3.5" />
                The guardrails would flag this edit. You can still send it.
              </div>
              <ul className="mt-1 list-disc pl-5 text-zinc-700">
                {warnings.map((w) => (
                  <li key={w.code + w.detail}>{w.detail}</li>
                ))}
              </ul>
            </div>
          )}

          {cited.length > 0 && !editing && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {cited.map((l) => (
                <button
                  key={l.id}
                  onClick={() => onOpenListing(l.id)}
                  className="inline-flex h-6 items-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2 text-[11px] text-zinc-700 hover:border-zinc-300 hover:bg-white"
                >
                  <span className="font-medium text-zinc-900">{l.reference}</span>
                  <span className="text-zinc-400">·</span>
                  <span className="tnum">{aedShort(l.priceAed)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3 border-t border-zinc-100 bg-zinc-50/60 px-4 py-2.5">
          {editing || noDraft ? <span className="text-xs text-zinc-500">Checked as you type. Warnings never block sending.</span> : <GuardrailLine draft={draft} />}
          <div className="ml-auto flex items-center gap-2">
            {editing || noDraft ? (
              <>
                {!noDraft && (
                  <Button variant="ghost" onClick={onCancelEdit}>
                    Cancel
                  </Button>
                )}
                <Button variant="primary" onClick={() => onSend(text)} disabled={text.trim() === ""}>
                  Send {noDraft ? "reply" : "edited"}
                </Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={onReject}>
                  Reject
                </Button>
                <Button onClick={onEdit}>Edit</Button>
                <Button variant="primary" onClick={onApprove}>
                  <Check className="size-3.5" />
                  Approve and send
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
      <ShortcutHint editing={editing} />
      <span className="sr-only">Draft for {conversation.leadName ?? conversation.leadPhone}</span>
    </div>
  );
}

/** Warnings for the text, checked 400 ms after typing stops; stale answers are dropped. */
function useWarnings(text: string, check: Props["check"]): GuardrailIssue[] {
  const [warnings, setWarnings] = useState<GuardrailIssue[]>([]);
  useEffect(() => {
    if (text.trim() === "") {
      setWarnings([]);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      check(text)
        .then((w) => live && setWarnings(w))
        .catch(() => live && setWarnings([]));
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // check is recreated on every render; the text is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return warnings;
}

function GuardrailLine({ draft }: { draft: ConsoleDraft }) {
  const g = draft.guardrails;
  if (!g.passed) return <Status tone="critical">Guardrails failed after {g.attempts} attempts</Status>;
  if (draft.regeneratedAfter.length > 0)
    return (
      <Status tone="good">
        Guardrails passed on attempt {g.attempts}
        <span className="font-normal text-zinc-500">, regenerated after {draft.regeneratedAfter.map((c) => ISSUE_LABEL[c]?.toLowerCase() ?? c).join(", ")}</span>
      </Status>
    );
  return <Status tone="good">Guardrails passed</Status>;
}

function ShortcutHint({ editing }: { editing: boolean }) {
  const item = (k: string, label: string) => (
    <span className="inline-flex items-center gap-1">
      <Kbd>{k}</Kbd>
      {label}
    </span>
  );
  return (
    <div className="mt-2 flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
      {editing ? (
        item("Esc", "cancel edit")
      ) : (
        <>
          {item("A", "approve")}
          {item("E", "edit")}
          {item("R", "reject")}
          <span className="inline-flex items-center gap-1">
            <Kbd>J</Kbd>
            <Kbd>K</Kbd>
            next / previous
          </span>
          {item("Esc", "cancel edit")}
        </>
      )}
    </div>
  );
}
