import { isolateLatinRuns, type ConsoleDraft, type ConversationDetail, type ListingCard } from "@lead-copilot/shared";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { MOCK_CONVERSATIONS, MOCK_NOW } from "./fixture.js";
import { editRatio, wordDiff } from "./diff.js";

/**
 * Local state for the static mock (M3 step 1): approve, edit and reject work, so the design can be
 * tried with the keyboard. Step 4 replaces this with TanStack Query hooks over the API.
 */
type Store = {
  conversations: ConversationDetail[];
  now: number;
  approve(conversationId: string, draftId: string): void;
  edit(conversationId: string, draftId: string, body: string): void;
  reject(conversationId: string, draftId: string): void;
  sendAsLead(conversationId: string, body: string): void;
};

const Ctx = createContext<Store | null>(null);

export function MockStoreProvider({ children }: { children: ReactNode }) {
  const [conversations, setConversations] = useState(MOCK_CONVERSATIONS);
  const now = MOCK_NOW;

  const store = useMemo<Store>(() => {
    const update = (conversationId: string, fn: (c: ConversationDetail) => ConversationDetail) =>
      setConversations((cs) => cs.map((c) => (c.id === conversationId ? fn(c) : c)));
    const decide = (conversationId: string, draftId: string, patch: (d: ConsoleDraft) => ConsoleDraft, send: (d: ConsoleDraft) => string | null) =>
      update(conversationId, (c) => {
        const at = new Date(now).toISOString();
        let sent: string | null = null;
        const drafts = c.drafts.map((d) => {
          if (d.id !== draftId || d.status !== "pending") return d;
          sent = send(d);
          return { ...patch(d), decidedAt: at };
        });
        const messages = sent ? [...c.messages, { id: `out-${draftId}`, direction: "outbound" as const, body: sent, at, draftId }] : c.messages;
        return { ...c, drafts, messages, attention: "waiting", attentionReason: null, lastMessage: messages.at(-1) ?? c.lastMessage, profileChanged: [] };
      });
    return {
      conversations,
      now,
      // Sent text gets Latin runs isolated in Arabic replies, after the guardrails (as the API will do).
      approve: (cid, did) => decide(cid, did, (d) => ({ ...d, status: "approved" }), (d) => (d.body === null ? null : isolateLatinRuns(d.body))),
      edit: (cid, did, body) =>
        decide(
          cid,
          did,
          (d) => {
            const diff = wordDiff(d.body ?? "", body);
            return { ...d, status: "edited", finalBody: body, editDiff: diff, editRatio: editRatio(diff) };
          },
          () => isolateLatinRuns(body),
        ),
      reject: (cid, did) => decide(cid, did, (d) => ({ ...d, status: "rejected" }), () => null),
      sendAsLead: (cid, body) =>
        update(cid, (c) => {
          const m = { id: `in-${c.messages.length}`, direction: "inbound" as const, body, at: new Date(now).toISOString(), draftId: null };
          return { ...c, messages: [...c.messages, m], lastMessage: m, turnRunning: true };
        }),
    };
  }, [conversations, now]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside MockStoreProvider");
  return s;
}

/**
 * Mock of the warnings the API returns for an edited draft (it runs validateDraft): prices written in
 * the text that no cited listing has. Enough to design the warning state.
 */
export function mockEditWarnings(text: string, listings: ListingCard[], cited: string[]): string[] {
  const prices = new Set(listings.filter((l) => cited.includes(l.id)).map((l) => l.priceAed));
  const out: string[] = [];
  for (const m of text.matchAll(/AED\s?([\d,]+)/g)) {
    const n = Number((m[1] ?? "").replace(/,/g, ""));
    if (!prices.has(n)) out.push(`"${m[0]}" (price) does not match any cited listing`);
  }
  return out;
}
