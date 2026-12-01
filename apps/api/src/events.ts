/**
 * In-process event bus behind the SSE stream. Events carry ids only; the console refetches what it
 * needs, so an event can never carry stale data.
 */
export type ApiEvent =
  | { type: "message.created"; conversationId: string; messageId: string }
  | { type: "turn.started"; conversationId: string }
  | { type: "turn.finished"; conversationId: string; draftId: string | null }
  | { type: "draft.updated"; conversationId: string; draftId: string }
  | { type: "profile.updated"; conversationId: string }
  | { type: "conversation.updated"; conversationId: string }
  | { type: "crm.synced"; conversationId: string };

export type EventBus = {
  emit(event: ApiEvent): void;
  subscribe(listener: (event: ApiEvent) => void): () => void;
};

export function createEventBus(): EventBus {
  const listeners = new Set<(e: ApiEvent) => void>();
  return {
    emit(event) {
      for (const l of listeners) {
        try {
          l(event);
        } catch (err) {
          console.error("event listener failed", err);
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
