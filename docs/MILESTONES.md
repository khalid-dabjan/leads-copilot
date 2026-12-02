# Milestones

Each milestone ends in something that runs. Stop after any of them and the repo still tells a coherent story.

## M0. Foundation (done)
- [x] Spec, architecture, decisions log, CLAUDE.md
- [x] pnpm monorepo, TypeScript config, docker-compose with Postgres + pgvector
- [x] Database schema
- [x] Shared zod schemas (`packages/shared`)
- [x] Deterministic seed data: 200 listings, 6 agents, messy mock CRM contacts
- [x] Starter eval cases

## M1. Agent core on the command line
- [x] Provider config and client factory (Anthropic API / Bedrock Mantle) with unit tests, `pnpm smoke`
- [x] Per-call run logging wrapper (tokens, cost, latency) on top of `MessagesClient`
- [x] Extractor: conversation + current profile to `LeadProfilePatch` + `action` (structured output)
- [x] Drafter: profile + action + listings to reply with `citedListingIds`
- [x] Guardrail validator with unit tests
- [x] `pnpm agent:chat` interactive CLI using in-memory listings

## M2. Inventory and CRM through MCP
- [x] Load seed listings into Postgres, generate embeddings
- [x] `mcp-inventory`: `search_listings`, `get_listing`, `list_communities` (plus `list_buildings`)
- [x] Mock CRM service with the messy seed data
- [x] CRM adapter: phone normalization, dedupe, status mapping
- [x] `mcp-crm`: `find_contact`, `upsert_lead`, `add_note`
- [x] Agent uses MCP tools instead of in-memory data

## M3. Console
- [x] API core: idempotent WhatsApp webhook, one turn per conversation (queue + advisory lock, coalescing), persistence, SSE, startup recovery
- [x] API: approve / edit / reject with CRM sync, runs summary, passcode, rate limits, daily budget
- [x] Chat simulator (lead side) posting WhatsApp-shaped payloads
- [x] Approval queue: approve / edit / reject, with diff stored on edit
- [x] Lead profile panel that fills in live
- [x] CRM record view
- [x] Seeded demo: scenarios recorded once from real runs, `demo:load` and "Reset demo" replay them, `pnpm dev`

## M4. Evals and observability
- [x] Minimal runner with deterministic checks
- [x] 40 to 50 cases across all categories in `evals/README.md` (49, each with `failsIf`, linted to be able to fail)
- [x] Runner with deterministic checks and model-judged tone and language (blind judge on its own tier, D26; failing cases rerun for flakiness)
- [x] Markdown report (`evals/reports/latest.md`); baseline saved as `evals/reports/baseline-m4.md`
- [x] Red-team mode: careless drafter, independent auditor, guardrail catch rate (D27); saved as `evals/reports/redteam-m4.md`
- [ ] Judge calibration: `pnpm eval:calibrate` sample created (`evals/calibration/labels.json`), awaiting hand labels
- [x] Triage the M4 baseline and red-team failures: product fixes, validator additions, semantic guard (D28, D29); `after-m4.md` and `redteam-after-m4.md`
- [x] Runs dashboard: cost per conversation, p95 latency, action mix, guardrail failures

## M5. Ship
- [ ] Deploy (API + console + Postgres) behind a passcode with rate limiting
- [ ] README with screenshots, results, and how to run
- [ ] 2 to 3 minute demo video
- [ ] Deck built from `docs/`

## Backlog
- [ ] Near-miss alternatives: when nothing matches, relax one constraint (adjacent community, budget +10%, or one bedroom fewer) and present the results as labelled alternatives, like the off-plan fallback (D18).
