# Architecture

## Components

```mermaid
flowchart LR
  WA[WhatsApp-shaped webhook<br/>or console chat simulator] --> API
  subgraph API[apps/api : TypeScript, Hono]
    Q[Job queue<br/>per-conversation lock] --> AG[packages/agent<br/>state machine]
  end
  AG -- extract / route --> FAST[(Claude fast model<br/>via Bedrock)]
  AG -- draft reply --> SMART[(Claude smart model<br/>via Bedrock)]
  AG -- MCP --> INV[packages/mcp-inventory]
  AG -- MCP --> CRMMCP[packages/mcp-crm]
  INV --> PG[(Postgres + pgvector)]
  CRMMCP --> ADP[CRM adapter<br/>normalize, dedupe]
  ADP --> MCRM[services/mock-crm<br/>messy REST API]
  AG --> RUNS[(agent_runs<br/>tokens, cost, latency)]
  CON[apps/console : React + Vite] --> API
```

- **apps/api**: receives inbound messages, enqueues one job per conversation (a per-conversation lock prevents two drafts racing), exposes endpoints for the console (conversations, drafts, approve/edit/reject, runs).
- **packages/agent**: the agent loop. Pure TypeScript, no HTTP. Takes a conversation and returns a `AgentTurn` plus a run log. Easy to run from the CLI and from the eval runner.
- **packages/mcp-inventory**: MCP server with tools `search_listings`, `get_listing`, `list_communities`. Hard filters in SQL, soft ranking with pgvector.
- **packages/mcp-crm**: MCP server with tools `find_contact`, `upsert_lead`, `add_note`. Talks to the CRM only through an adapter interface, so a new agency means a new adapter, not a new agent.
- **services/mock-crm**: a deliberately inconsistent CRM (mixed field names, phone formats, date formats, duplicates, free-text statuses) to show real integration work.
- **packages/shared**: zod schemas and types used everywhere. The single source of truth for `LeadProfile`, `Listing`, `AgentTurn`, `RunLog`.
- **apps/console**: chat simulator, approval queue, lead profile panel, runs dashboard.
- **evals/**: cases, runner, report. Calls `packages/agent` directly.

## One turn, step by step

```mermaid
sequenceDiagram
  participant L as Lead
  participant API as api
  participant A as agent
  participant F as fast model
  participant I as mcp-inventory
  participant S as smart model
  participant G as guardrails
  participant H as human agent (console)
  participant C as mcp-crm
  L->>API: message (WhatsApp payload)
  API->>A: run turn (conversation id)
  A->>F: extract LeadProfile patch + choose action
  alt action = recommend or propose_viewing
    A->>I: search_listings(filters, soft query)
    I-->>A: candidate listings
  end
  A->>S: draft reply (profile, action, listings, tone)
  S-->>A: reply + cited listing ids
  A->>G: validate (ids exist, numbers match, language, handoff rules)
  G-->>A: pass, or fail with reasons (one retry, then handoff)
  A-->>API: AgentTurn + RunLog
  API-->>H: draft in approval queue
  H->>API: approve / edit / reject
  API->>C: upsert_lead(profile, summary)
```

## Model routing

| Step | Model tier | Why |
| --- | --- | --- |
| Extraction and action choice | fast | Structured output, short context, runs on every message |
| Reply drafting | smart | Tone, language quality, Arabic |
| Eval judging (tone, language) | smart | Only offline |

Both tiers are configured by environment variables. The provider is switchable between Bedrock and the Anthropic API (`LLM_PROVIDER`).

## Cost and context control

- The extractor sees the last N messages plus the current `LeadProfile`, not the full history.
- The drafter sees the profile, the chosen action, at most 3 listings in a compact form, and the last few messages.
- Every model call is logged to `agent_runs` with input and output tokens, cost, latency, and outcome. The dashboard shows cost per conversation and p95 latency.

## Data model

See `db/schema.sql`. Main tables: `agencies`, `agents`, `listings` (with `embedding vector(1024)`), `conversations`, `messages`, `lead_profiles`, `drafts`, `agent_runs`.
