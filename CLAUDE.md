# Lead Copilot

AI copilot that drafts replies to WhatsApp property leads, qualifies them, matches them to the agency's inventory, and syncs them to a CRM. A human approves every outbound message.

Read before working: `docs/SPEC.md` (what and why), `docs/ARCHITECTURE.md` (how), `docs/DECISIONS.md` (why this way), `docs/MILESTONES.md` (what is next).

## Stack

- TypeScript everywhere, ESM, Node 22, pnpm workspaces
- API: Hono (`apps/api`)
- Console: React + Vite + Tailwind (`apps/console`)
- LLM: Anthropic Messages API on two providers, switched by `LLM_PROVIDER`. Develop and test on `anthropic` (the default); `bedrock` must keep working (see D10):
  - `bedrock`: `AnthropicBedrockMantle` from `@anthropic-ai/bedrock-sdk` (the `bedrock-mantle` endpoint, same Messages API shape). Do NOT use the legacy `AnthropicBedrock` client, `InvokeModel`, or `Converse` (`bedrock-runtime`). Model IDs carry an `anthropic.` prefix, e.g. `anthropic.claude-haiku-5-5`.
  - `anthropic`: `Anthropic` from `@anthropic-ai/sdk`. Model IDs without prefix, e.g. `claude-haiku-5-5`.
  - Only use features available on both: Messages, tool use, structured outputs, prompt caching, thinking. Bedrock does not support the Files API, server-side tools (web search, code execution), the MCP connector, Agent Skills, or Message Batches. MCP servers are called from our own code, never through the hosted MCP connector.
- MCP: `@modelcontextprotocol/sdk`
- DB: Postgres 16 + pgvector (docker-compose), plain SQL via `postgres` (porsager). No ORM.
- Validation: zod at every boundary
- Tests: vitest

## Layout

```
apps/api              HTTP + queue, no business logic
apps/console          UI
packages/shared       zod schemas and types (source of truth)
packages/agent        agent loop, prompts, guardrails (pure, no HTTP, no DB access except through tools)
  src/llm/            provider config, client factory, logging wrapper, pricing (the only place that touches an SDK)
packages/mcp-inventory  MCP server over listings
packages/mcp-crm        MCP server over the CRM adapter
services/mock-crm     intentionally messy CRM
db/                   schema.sql
data/                 generated seed fixtures (committed, deterministic)
scripts/              seed generator and loaders
evals/                cases, runner (workspace package), reports
docs/                 spec, architecture, decisions, milestones
```

## Commands

```
pnpm install
docker compose up -d          # Postgres + pgvector on :5432
pnpm db:migrate               # apply db/schema.sql (empty db) and db/migrations/*.sql once each
pnpm db:load                  # upsert data/agency.json + data/listings.json into Postgres (idempotent)
pnpm db:embed                 # embed listings with Voyage (missing, other model, or changed text only)
pnpm mock-crm                 # messy mock CRM on MOCK_CRM_URL (:4010), in-memory state
pnpm api                      # API on :4000 (needs Postgres with db:migrate + db:load); serves the built console if apps/console/dist exists
pnpm console                  # console dev server on :5173 (proxies /api, /events, /webhooks to the API)
pnpm dev                      # mock CRM + API + console together (needs Postgres with db:migrate + db:load)
pnpm build                    # production build: console (Vite) + API bundle (esbuild) into apps/api/dist; run with node apps/api/dist/main.js (D30)
pnpm deploy:seed              # on the server, after pnpm build: migrations, db:load, db:embed, demo:load (needs DEMO_MODE=1; safe to re-run)
pnpm deploy:check [url]       # from your laptop: certificate, /healthz, login page, SSE ping within 30 s (DEPLOY_PASSCODE or prompt); docs/DEPLOY.md
pnpm screenshots <step>       # PNGs of every console screen at 1440x900 into docs/screenshots/<step>/ (static mock)
pnpm screenshots:live <step>  # the same from the running console with the seeded demo (pnpm dev + demo:load first)
DEMO_MODE=1 pnpm demo:record  # play data/demo/scenarios.json with real models (~$0.10), save data/demo/demo-state.json
DEMO_MODE=1 pnpm demo:load    # replace the conversations with the recorded demo, shifted to now; no model calls
pnpm seed:generate            # regenerate data/*.json (deterministic)
pnpm typecheck
pnpm test
pnpm smoke                   # one tiny call per model tier, plus one embedding, through the providers in .env
pnpm smoke --provider bedrock
pnpm agent:chat              # interactive CLI, you play the lead; /case <id> runs a starter eval case (--inventory memory skips Postgres); /crm syncs to the mock CRM
pnpm eval                    # evals/cases/*.json: deterministic checks + blind model judge (judge tier), failing cases rerun twice; writes evals/reports/latest.md
pnpm eval --save baseline-m4 # also copy the report to evals/reports/baseline-m4.md (+ .json); --reruns N, a case-id filter as first arg
pnpm eval --drafter redteam  # careless drafter + independent auditor: guardrail catch rate, writes evals/reports/redteam-latest.md
pnpm eval:calibrate          # sample 25 judge/auditor verdicts to label by hand (evals/calibration/labels.json); run again for agreement
pnpm eval:retrieval          # soft-query retrieval with vs without embeddings (--embedder fake: no network)
pnpm eval:crm                # CRM normalization report over the mock CRM seed (evals/reports/crm-normalization-m2.md)
```

Add new scripts to the root `package.json` and list them here.

## Rules

- Types come from `packages/shared`. Never redefine a schema locally. Change the schema there first.
- The agent package must stay pure: inputs in, `AgentTurn` + `RunLog` out. All side effects go through tools or the caller.
- All model access goes through `packages/agent/src/llm/` (`loadLlmConfig()`, `createMessagesClient()`) or, for embeddings, `packages/agent/src/embeddings/` (`loadEmbeddingConfig()`, `createEmbedder()`, `createLoggedEmbedder()`). Never import `@anthropic-ai/sdk` or `@anthropic-ai/bedrock-sdk` anywhere else, never call an embeddings API directly, and never hard-code a model ID: ask for a tier (`"fast"` or `"smart"`) with `modelFor(config, tier)`.
- Every model call produces a `RunLog` (packages/shared): tokens, cost, latency, model, step, prompt version, outcome. The logging wrapper belongs in `packages/agent/src/llm/`, on top of `MessagesClient`. The agent only returns `RunLog[]`; it never writes them anywhere. The caller persists them: the CLI prints them in M1, the API writes them to the `agent_runs` table from M2/M3.
- Prices per model live in one table in `packages/agent/src/llm/pricing.ts` (USD per million input and output tokens, plus cache reads/writes). Take them from the official pricing page and record the date checked. If a model's price is unknown, log cost as 0 and flag it; never guess.
- Structured outputs: validate every model response with the zod schemas from `packages/shared`, and treat a parse failure like any other error (one retry, then handoff). Check the installed SDK types for the exact request parameter instead of assuming one.
- Provider switching is covered by `src/llm/config.test.ts`. Keep it passing; add a case when you add config.
- Prompts live in `packages/agent/src/prompts/` as `.ts` files exporting functions, with a version string. Bump the version when changing a prompt.
- Never let a draft mention a listing, price, size, or bedroom count that is not in the tool results for that turn. The guardrail validator enforces this; do not weaken it to make a test pass.
- Hard constraints (purpose, budget, bedrooms, community) are SQL filters, never vector search. See D4.
- When you make a non-obvious choice, add a short entry to `docs/DECISIONS.md`.
- When you finish a milestone item, tick it in `docs/MILESTONES.md`.
- All data is synthetic. Never add scraped or real personal data.

## Style

- Small files, named exports, no default exports except React components.
- No `any`. Prefer `unknown` plus zod parsing.
- Writing in docs, UI copy, and prompts: plain and direct, no em dashes.
