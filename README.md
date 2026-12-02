# Lead Copilot

An AI copilot for real estate agencies: it answers every inbound WhatsApp lead in minutes, qualifies it, matches it to the agency's own inventory, and keeps the CRM clean. A human agent approves every message.

> Work in progress. See `docs/MILESTONES.md` for status.

## Why

Most property leads in the UAE arrive on WhatsApp, straight to an agent's phone. Replies are slow or missed, what the lead wants never reaches the CRM, and owners have no visibility. Lead Copilot drafts the first reply in the lead's language, asks only for what is missing, recommends only real listings, and writes a structured record into whatever CRM the agency uses.

## How it works

1. A fast model extracts a structured lead profile and picks the next action (ask, recommend, propose a viewing, hand off).
2. Inventory search uses SQL for hard constraints and embeddings for soft preferences.
3. A stronger model drafts the reply, citing only listings from the search.
4. Deterministic guardrails check every draft before an agent sees it.
5. The agent approves or edits; the lead is synced to the CRM through an adapter.

Details: [Spec](docs/SPEC.md) · [Architecture](docs/ARCHITECTURE.md) · [Decisions](docs/DECISIONS.md)

## Run locally

Needs Node 22, pnpm and Docker. Put an Anthropic API key in `.env` (and a Voyage key for soft ranking; without one, ranking falls back to price and dates).

```
pnpm install
cp .env.example .env          # add ANTHROPIC_API_KEY; set DEMO_MODE=1 for the seeded demo
docker compose up -d          # Postgres 16 + pgvector
pnpm db:migrate && pnpm db:load
pnpm db:embed                 # optional, needs VOYAGE_API_KEY
pnpm dev                      # mock CRM :4010, API :4000, console http://localhost:5173
pnpm demo:load                # in another terminal: 7 recorded demo conversations, no model calls
```

Open http://localhost:5173 and enter `DEMO_PASSCODE`. The left panel is the lead's phone: type as the lead (or start a new lead from a preset) and watch the draft, profile and listings arrive. Approve with `A`, edit with `E`, reject with `R`, move with `J` / `K`. Approving writes the lead to the mock CRM; the CRM tab shows the record as Lead Copilot reads it next to the raw record. The Runs page shows cost, latency and the action mix from every model call. "Reset demo" puts the recorded conversations back.

![Workspace](docs/screenshots/m3-step5/workspace-review.png)

| | |
|---|---|
| ![Arabic, sent with the CRM synced](docs/screenshots/m3-step5/workspace-arabic-crm.png) | ![Negotiation handed to a human](docs/screenshots/m3-step5/workspace-handoff.png) |
| ![Edited before sending, with the diff](docs/screenshots/m3-step5/workspace-edited-diff.png) | ![Runs dashboard](docs/screenshots/m3-step5/runs.png) |

Other commands: `pnpm test`, `pnpm typecheck`, `pnpm eval` (15 starter cases, about $0.11), `pnpm agent:chat` (the agent in a terminal). The full list is in `CLAUDE.md`.

## Deploy

The demo runs as one Node process behind Nginx on a Laravel Forge server, with Postgres in Docker. `pnpm build` produces the console and a plain-JS API bundle; the runbook is [docs/DEPLOY.md](docs/DEPLOY.md), the deploy files are in `deploy/`, and `pnpm deploy:check` verifies a deployment from your laptop.

## Data

All data is synthetic. Community names are real; buildings, prices, people, agencies, and permit numbers are invented. Nothing is scraped.
