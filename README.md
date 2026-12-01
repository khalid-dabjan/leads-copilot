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

```
pnpm install
cp .env.example .env
docker compose up -d
pnpm seed:generate
pnpm typecheck
```

## Data

All data is synthetic. Community names are real; buildings, prices, people, agencies, and permit numbers are invented. Nothing is scraped.
