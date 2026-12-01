/**
 * HTTP API (M1 to M3).
 * - POST /webhooks/whatsapp      WhatsAppInbound payload, idempotent on wa message id
 * - GET  /conversations          list with latest draft status
 * - GET  /conversations/:id      messages, profile, drafts
 * - POST /drafts/:id/approve | /edit | /reject
 * - GET  /runs/summary           cost per conversation, p95 latency, action mix
 * One job per conversation at a time (per-conversation lock).
 */
export {};
