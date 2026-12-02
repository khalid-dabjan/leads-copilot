# M3: API + console

## Context
M1 and M2 give us an agent that runs one turn over MCP (Postgres inventory with Voyage soft ranking, messy mock CRM behind an adapter). M3 makes it a product a person can see: an API that receives WhatsApp-shaped messages, runs turns safely, and persists everything, and a console where an agent approves drafts while the lead side is simulated next to it. The console is what the demo video shows, so visual quality is a requirement, and the design is reviewed as a static mock before any wiring.

Decided with you: live updates over SSE; the demo seed is recorded once from real runs and replayed; a static design mock comes first (pause for review); the lead simulator is a docked phone panel in the same frame as the agent workspace.

What exists:
- `packages/shared/src/whatsapp.ts`: the `WhatsAppInbound` schema and `extractInboundTexts()`.
- `db/schema.sql`: tables `conversations` (unique agency+phone), `messages` (`wa_message_id` unique), `lead_profiles`, `drafts`, `agent_runs`.
- `runTurn` and `TurnOutput` (`packages/agent/src/turn.ts`); `openInventory` / `openCrm` / `openEmbedder`; `buildCrmLead`.
- `validateDraft`.
- `insertRunLogs` (`packages/mcp-inventory/src/runs.ts`).
- The stubs `apps/api/src/index.ts` and `apps/console/README.md`.

## Step 1: Design system and static mock (pause for review)
Scaffold `apps/console`:
- **Stack:** Vite, React 19, TypeScript, Tailwind v4 (`@tailwindcss/vite`), react-router, TanStack Query.
- **Fonts:** self-hosted through `@fontsource`, so no external font requests. Inter for the UI and IBM Plex Sans Arabic for Arabic.

Every screen is built from real components fed by a typed fixture in `src/mock/`. That fixture's shape will later be the API's response types, defined in shared schemas.

**Design direction: restrained, quiet, data-first.**
- **Palette.** Neutral zinc surfaces: page zinc-50, cards white, 1px zinc-200 borders, text zinc-900 and zinc-600. One accent, teal-700, used only for primary actions, focus and live highlights. Status colours appear only as small dots and pills: amber for handoff or waiting on a human, emerald for passed or approved, rose for a guardrail failure, zinc for closed.
- **Type.** 14px UI, 15px chat text, 12px meta text. `tabular-nums` for money, milliseconds and counts. `dir="auto"` on every message and profile value, so Arabic sets right to left in IBM Plex Sans Arabic.
- **Shape.** 8px radius on cards, 16px on chat bubbles. Shadow only on the floating draft card (`shadow-sm`). 4px spacing grid. No gradients and no decorative illustration.
- **Motion.** 150–200ms fades for new messages. A profile field that changed this turn gets a soft teal background that fades over 2s, so the panel "fills in" on video. Nothing bounces.
- **Brand.** Neutral, not WhatsApp's look. The phone panel is a generic device frame with plain grey and white bubbles. Only the payload shape is WhatsApp's (D7).

**Workspace** (`/`), laid out for a 1440×900 recording frame:
```
┌──────────────┬────────────────┬──────────────────────────────┬─────────────────────┐
│ Lead phone   │ Conversations  │ Emily · +971 50 111 0001     │ [Profile] Listings  │
│ (collapsible)│ ● Needs review │ ┌ lead bubble              ┐ │  CRM   Run          │
│ ┌──────────┐ │   Emily  2m    │ │ Hi, looking for a 3 bed… │ │ intent    rent      │
│ │  bubbles │ │ ● Handoff      │ └──────────────────────────┘ │ community Arabian R.│
│ │          │ │   Sophie       │        agent bubble (sent) ┐ │ bedrooms  3         │
│ ├──────────┤ │ ○ Waiting      │ ┌ DRAFT ──────────────────┐ │ budget    AED 240k  │
│ │ type…  ⏎ │ │   Lina         │ │ Recommend · en · 3 cited│ │ move-in   28 Feb 27 │
│ └──────────┘ │ ○ Closed       │ │ text…                   │ │ pets      yes       │
│ phone picker │   spam         │ │ [DNC-R-ARR-093 227k] …  │ │ missing   none      │
│              │                │ │ ✓ guardrails, try 1     │ │                     │
│              │                │ │ $0.009 · 7.2 s          │ │                     │
│              │                │ │ [Approve] [Edit] [Reject]│ │                     │
└──────────────┴────────────────┴──────────────────────────────┴─────────────────────┘
```
- **Conversation list.** Grouped by attention: needs review, handoff, waiting on lead, closed. Each row shows last-message preview, relative time and a status dot.
- **Draft card.** Action pill (e.g. "Handoff · negotiation"), language tag, and the text. Edit turns the text into a textarea and shows guardrail warnings on the edited text; they warn but never block. Cited listing chips show ref, community and price and open the Listings tab. Then the guardrail line, e.g. "Passed on attempt 2, regenerated after number_not_in_listings", the turn's cost and time to draft, and the Approve, Edit and Reject buttons. A handoff without a draft shows an amber "Needs a human: negotiation" banner and an empty composer for a manual reply.
- **Right panel tabs.**
  - **Profile:** live, with changed-field highlight and missing fields listed.
  - **Listings:** cards for listings considered this turn, cited ones marked, plus the soft ranking note.
  - **CRM:** the normalized contact next to the raw record(s) in a monospace block, duplicates and alternate names, sync status and a retry button.
  - **Run:** a table of the turn's model calls (step, model, tokens, cost, latency, outcome), like the CLI.
- **Edited drafts** show a word diff, insertions in teal and deletions struck through in zinc, plus the edit ratio.

**Runs dashboard** (`/runs`), built following the dataviz skill:
- KPI tiles: conversations, median cost per conversation, time to first draft p50/p95, edit rate, guardrail regeneration rate, handoff rate.
- Charts: action mix as one horizontal stacked bar, a time-to-first-draft histogram, cost per conversation as a sorted bar list.
- A guardrail failures table: issue code counts, then recent failures that link to their conversation.
- Hand-built SVG, no chart library.

**Login** (`/login`): one passcode field, centred, nothing else.

Verify: take screenshots of every screen at 1440×900 with Claude in Chrome, including an Arabic conversation, a handoff and an edited draft. **Pause for your review.** Commit.

## Step 2: API core: webhook, turn runner, persistence, SSE
**`db/migrations/003_m3_console.sql`**:
- **`drafts`:** `body` becomes nullable (a handoff can have no draft). Status gains `superseded` and `closed`. New columns `handoff_reason`, `turn jsonb` (AgentTurn plus extraction and search info), `inbound_message_id`, `time_to_draft_ms`, `final_body`, `edit_diff jsonb`, `edit_ratio`, `decided_by`.
- **`messages`:** gains `draft_id`, for outbound messages sent from a draft.
- **`conversations`:** gains `crm_synced_at`, `crm_sync_error` and `last_activity_at`.

**`apps/api/src`**, keeping HTTP and orchestration thin with logic in the agent and shared packages (CLAUDE.md):
- **`config.ts`:** env parsed with zod: `DATABASE_URL`, `DEMO_PASSCODE`, `SESSION_SECRET`, `WHATSAPP_APP_SECRET`, `MOCK_CRM_URL`, `DEMO_DAILY_BUDGET_USD`, `PORT`.
- **`deps.ts`:** a `Deps` object containing a `postgres` client, logged LLM client, embedder, inventory (MCP over stdio, one long-lived connection), CRM (MCP over stdio) and an event bus. Tests inject in-memory versions: fake LLM client, in-memory inventory, and the mock CRM adapter in-process.
- **`repo/*.ts`:** plain SQL for conversations, messages, profiles, drafts and runs, with `insertRunLogs` moved here.
- **`routes/webhook.ts`:**
  - `GET` handles the WhatsApp verify challenge.
  - `POST /webhooks/whatsapp` validates `WhatsAppInbound` and accepts either an `X-Hub-Signature-256` HMAC or a logged-in console session (the simulator).
  - It upserts the conversation by agency and phone, then inserts the message with `ON CONFLICT (wa_message_id) DO NOTHING`. A duplicate means no new message and no new turn: that's the idempotency.
  - It enqueues a turn and replies 200 right away.
- **`turns/runner.ts`, one turn per conversation at a time:**
  - An in-process queue keyed by conversation id, plus `pg_try_advisory_lock` as a guard if a second API instance ever runs.
  - **Coalescing:** messages that arrive while a turn runs trigger exactly one follow-up turn that sees all of them. A still-pending draft from an older turn becomes `superseded` when the newer one lands.
  - A turn loads the messages and profile, calls `runTurn` with the real date, then saves the profile, the draft row (including `close` and handoff rows) and every RunLog. It emits SSE events.
  - `time_to_draft_ms` is measured from the inbound message's arrival.
- **`routes/events.ts`:** `GET /events` is an SSE stream (Hono `streamSSE`) carrying `conversation.updated`, `message.created`, `draft.updated`, `profile.updated` and `crm.synced`, each with ids only. The console refetches what it needs.
- **Read endpoints:** `GET /conversations` (list with attention state), `GET /conversations/:id` (messages, profile, drafts, CRM sync state), `GET /conversations/:id/runs`.

Tests (vitest, a fresh `lead_copilot_api_test` database, created the same way as in `mcp-inventory`):
- Duplicate `wa_message_id` gives one message and one turn.
- A bad signature gets 401.
- Two messages in quick succession: the turns are serialized, the older draft is superseded, and the newer draft has seen both messages.
- Handoff and close rows.
- RunLogs persisted with the conversation id.
- SSE emits on a new draft.

The agent package exports its fake client and fixtures as `@lead-copilot/agent/testing`. Commit.

## Step 3: Approval, CRM sync, summary, auth, limits
- **`POST /drafts/:id/approve`:** the outbound message is stored (simulated send) and the status set to approved. Then the CRM is synced with `buildCrmLead` and `upsert_lead` over MCP, which is idempotent (D20). The result is saved on the conversation and a `crm.synced` event emitted. A sync failure never fails the approval: the error is stored and shown, with `POST /conversations/:id/crm/sync` to retry. Approving a draft that's already decided returns 409.
- **`POST /drafts/:id/edit {body}`:**
  - Sends the edited text.
  - Stores `final_body`, a word diff from `jsdiff` (`diffWordsWithSpace`), and `edit_ratio` (the share of characters changed).
  - Returns `validateDraft` warnings on the edited text; they warn, never block.
  - The CRM is synced as on approve.
  - A handoff with no draft uses the same endpoint as a manual reply.
- **`POST /drafts/:id/reject {reason?}`.**
- **`GET /conversations/:id/crm`:** the live `find_contact` result, normalized plus raw.
- **`GET /runs/summary?since=`, computed in SQL:**
  - Conversation count; cost per conversation (list and median); time to first draft p50/p95 (from `drafts.time_to_draft_ms`).
  - Action mix; handoff rate; guardrail regeneration rate (turns with a `guardrail_fail` run); guardrail failures by issue code and the most recent ones.
  - Edit rate (edited out of decided); total cost; embed fallbacks.
- **Auth:** `POST /auth/login {passcode}` sets an httpOnly, SameSite=Lax cookie signed with HMAC from `SESSION_SECRET`, valid 12 hours. Everything except the webhook (which has a signature) and login needs the cookie. Plus `/auth/me` and `/auth/logout`.
- **Rate limits** (in-memory sliding windows):
  - login: 5 per minute per IP;
  - webhook and simulator: 20 per minute per IP;
  - turns: one per conversation per 3 seconds, coalesced.
- **Daily budget:** `DEMO_DAILY_BUDGET_USD` (default $2) is checked against today's `agent_runs` cost. Past it, new turns are not run and the conversation shows "Daily demo budget reached". Messages are still stored.
- **Tests:**
  - Approve stores the outbound message, syncs the CRM, and a second approve gets 409.
  - Edit stores the diff and ratio, and edit rate is counted.
  - Reject; a manual reply on a handoff.
  - A CRM-down approval still succeeds and stores the error.
  - Summary maths on fixed fixtures; 401 without a cookie; 429 past a limit; turns stop at the budget.
- **D22** covers the turn runner (queue, lock, coalescing, superseded). **D23** covers auth, rate limits and the budget cap.
- Commit.

## Step 4: Console wired to the API
- **Data:** TanStack Query hooks per endpoint, with response types from the shared schemas added in step 1. One `useEvents()` hook opens the SSE stream and invalidates the matching queries, reconnecting on drop.
- **Lead phone panel:**
  - Picks or creates a lead: phone and name, with a few preset demo leads, the starter cases among them.
  - Posts a WhatsApp Cloud API payload (built in the client from a `wa_message_id` uuid and a timestamp) to `/webhooks/whatsapp`.
  - Shows outbound messages once approved.
  - Shows a typing indicator while a turn is running (a `turn.started` event).
- **Workspace and dashboard:** the step 1 components move onto live data. Approve, edit and reject update optimistically. The CRM tab loads live, and the dashboard reads `/runs/summary`.
- **Tests and checks:**
  - Vitest and Testing Library on the pure pieces: diff rendering, formatters, attention grouping.
  - A full manual run in Chrome: send as Emily, watch the draft appear and the profile fill in, edit and approve, check the CRM tab, check the dashboard.
- Commit.

## Step 5: Seeded demo state, `pnpm dev`, finish
- **`data/demo/scenarios.json`.** Scripted conversations:
  1. Emily, Arabian Ranches: a draft pending approval.
  2. محمد, Arabic JVC: approved and synced to the CRM.
  3. Sophie, a negotiation: a handoff waiting for a human.
  4. Lina: a multi-turn conversation of ask, then recommend, then a viewing proposal pending.
  5. Dmitri, investor: a draft edited before sending, which shows the diff.
  6. Spam: closed.
  7. Rahul, Hinglish: approved.
- **`pnpm demo:record`** plays the scenarios through the real API service layer with real models (about $0.30, once). It saves `data/demo/demo-state.json`, which is committed: conversations, messages, profiles, drafts with their turns, and RunLogs, with timestamps stored relative to the end of the run.
- **`pnpm demo:load`** (no model calls, refuses unless `DEMO_MODE=1`):
  - Clears the conversation tables and the RunLogs linked to them, then inserts the fixture shifted to "now", so the conversations read as today's.
  - Replays CRM sync for approved conversations (idempotent), which needs the mock CRM.
  - `POST /demo/reset` does the same from the console, for re-takes.
- **`pnpm dev`:** runs `mock-crm`, `api` and `console` in parallel. The API refuses to start with a clear hint when Postgres or the seed is missing.
- **Closing work:** final screenshots, `pnpm eval` must stay 15/15, and the README section on running the console. **D24** covers the console design, **D25** the demo seed.
- **Milestones:** tick M3, and the M4 "Runs dashboard" line. Add M3 lines for the API.
- Commit. **Pause for your review.**

## After each step
`pnpm typecheck && pnpm test` with exit codes checked, then a commit whose message says what works. New scripts (`dev`, `demo:record`, `demo:load`) go in the root `package.json` and CLAUDE.md, and new env vars in `.env.example`.

## Verification
- API integration tests against a fresh test database:
  - Idempotency.
  - Lock and coalescing.
  - Approve, edit and reject with CRM sync.
  - Summary maths.
  - Auth, rate limits and the budget cap.
- The console's pure pieces under vitest.
- Claude in Chrome screenshots at 1440×900 of every screen after steps 1, 4 and 5.
- A live end-to-end session: message, draft, edit, approve, CRM record, dashboard.
- `pnpm eval` 15/15 (the agent is unchanged).
- `pnpm demo:load` twice gives the same state.
