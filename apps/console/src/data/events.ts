import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

type ApiEvent = { type: string; conversationId?: string };

/** Which cached queries an API event makes stale. Events carry ids only, so the console refetches. */
export function queriesFor(e: ApiEvent): (readonly unknown[])[] {
  const keys: (readonly unknown[])[] = [["conversations"], ["summary"]];
  if (e.conversationId) keys.push(["conversation", e.conversationId]);
  if (e.type === "crm.synced" && e.conversationId) keys.push(["crm", e.conversationId]);
  return keys;
}

const EVENT_TYPES = ["message.created", "turn.started", "turn.finished", "draft.updated", "profile.updated", "conversation.updated", "crm.synced"];

/** One EventSource for the app; the browser reconnects on its own, and we refetch everything when it does. */
export function useEvents(qc: QueryClient, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const es = new EventSource("/events");
    const onEvent = (msg: MessageEvent) => {
      try {
        const e = JSON.parse(String(msg.data)) as ApiEvent;
        for (const key of queriesFor(e)) void qc.invalidateQueries({ queryKey: key });
      } catch {
        /* ignore malformed events */
      }
    };
    for (const t of EVENT_TYPES) es.addEventListener(t, onEvent);
    es.addEventListener("ready", () => void qc.invalidateQueries());
    return () => es.close();
  }, [qc, enabled]);
}
