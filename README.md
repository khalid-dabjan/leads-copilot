# Lead Copilot

**Every WhatsApp property lead answered in minutes, in the lead's own language, with an agent approving every message.**

Lead Copilot reads an inbound lead, works out what they want, matches it to the agency's own inventory, drafts a reply that cites only real listings, checks that draft with several guardrails, and syncs a clean record into the agency's CRM once an agent approves it.

- **Live demo:** https://leads-copilot-j2xpx9zb.on-forge.com (the passcode is in my application)
- Built in 3 days with Claude Code, from an empty repo to the deployed demo. The plan for each milestone is in [`docs/plans/`](docs/plans/), and every non-obvious choice is in the [decisions log](docs/DECISIONS.md).

![The agent's workspace: lead phone, conversation queue, a draft with three cited listings, and the lead profile filling in](docs/screenshots/m3-step5/workspace-review.png)

## Results

|                                                                               |                                                                         |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Eval cases passing (49 cases, first run)                                      | **22 → 44** after triage                                                |
| Real guardrail violations blocked (red team)                                  | **24 of 25**                                                            |
| Relevant listings in the top 3 for soft wishes ("sea view", "قريب من المترو") | **53% → 94%** with embeddings                                           |
| Messy CRM records normalised                                                  | **60 raw → 48 contacts**, 10/10 duplicate pairs, 0 false merges         |
| Cost and speed                                                                | about **1 cent** per lead turn, a draft in **under 10 s** at the median |

How each number was measured, and what it doesn't prove, is under [Evidence](#evidence) and [Limits](#limits).

## Why

Over half of property leads arrive on WhatsApp, straight to an individual agent's phone, while brokerages manage twice the listings they did three years ago. Replies are slow or missed, especially after hours and in Arabic. What the lead wants stays in a chat and never reaches the CRM, so the owner can't see response times or dropped leads.

## How it works

```mermaid
flowchart LR
  L[Lead on WhatsApp] --> X[Extract<br/>fast model]
  X --> T{Handoff<br/>trigger?}
  T -- yes --> H[Holding message<br/>human takes over]
  T -- no --> M[Match<br/>SQL filters, then embeddings]
  M --> D[Draft<br/>smart model]
  D --> G[Guardrails<br/>validator + semantic guard]
  G -- fail twice --> H
  G -- pass --> A[Agent approves<br/>or edits]
  A --> C[CRM sync<br/>through an adapter]
```

1. **Extract.** A fast model (Claude Haiku 5.5) turns the conversation into a structured lead profile: intent, budget, area, bedrooms, move-in date, financing, language.
2. **Decide.** Ask for what's missing, recommend, propose a viewing, close spam, or hand off. Negotiation, contracts, complaints, abuse and requests for a person are matched deterministically and go to a human before anything is drafted.
3. **Match.** Code, not the model, builds the search: budget, bedrooms, purpose and area are SQL filters and are never relaxed. Voyage embeddings only rank the survivors for soft wishes such as views or "quiet".
4. **Draft.** A stronger model (Claude Sonnet 5.5) writes the reply in the lead's language and the agency's tone, citing only listings returned by the search.
5. **Check.** A deterministic validator checks every price, size, bedroom count, listing reference, building name, language and promise, then a semantic guard on the fast model catches paraphrased promises and missed handoffs. One regeneration, then a handoff.
6. **Approve and sync.** An agent approves, edits or rejects. Edits are stored with a diff, so the edit rate becomes the quality metric. Approval writes the lead into the CRM through an adapter that normalises phones, dates, budgets and statuses.

## Architecture

| Part                                               | What it does                                                                                                                                                                              |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`apps/api`](apps/api)                             | Hono API: WhatsApp-shaped webhook (idempotent), a queue per conversation with coalescing, persistence, live updates over SSE, approval and CRM sync, auth, rate limits, a daily spend cap |
| [`apps/console`](apps/console)                     | React console: lead phone simulator, approval queue with keyboard shortcuts, live lead profile, CRM view, runs dashboard                                                                  |
| [`packages/agent`](packages/agent)                 | The agent loop, pure TypeScript with no side effects: extract, decide, match, draft, validate. Prompts are versioned; every model call is logged with tokens, cost and latency            |
| [`packages/mcp-inventory`](packages/mcp-inventory) | MCP server over Postgres + pgvector: hard filters in SQL, soft ranking with embeddings                                                                                                    |
| [`packages/mcp-crm`](packages/mcp-crm)             | MCP server over a CRM adapter: normalisation, dedupe, forward-only status                                                                                                                 |
| [`services/mock-crm`](services/mock-crm)           | A deliberately messy CRM: three record shapes, mixed phone and date formats, duplicates                                                                                                   |
| [`evals`](evals)                                   | Eval cases, runner, model judge, red team, calibration, retrieval and CRM reports                                                                                                         |

The models run on the Anthropic API or Amazon Bedrock, switched by one setting (`LLM_PROVIDER`). Both serve the same Messages API, and the agent only asks for a model tier, never a model ID. More in [Architecture](docs/ARCHITECTURE.md) and [Spec](docs/SPEC.md).

## Evidence

All reports are committed in [`evals/reports/`](evals/reports/).

**Eval set.** 49 cases in English, Arabic, Arabizi, Hinglish, French and Russian, including adversarial prompts, prompt injection and multi-turn changes of mind. Every case lists how it can fail, and a test enforces that. Deterministic checks cover the action, profile fields, cited listings and guardrails. A model judge (Claude Opus 5.5) checks tone, language and case-specific criteria without ever seeing the expected answer. Failing cases are rerun twice to separate consistent failures from flaky ones.

|                               | Before triage  | After          |
| ----------------------------- | -------------- | -------------- |
| Cases passed on the first run | 22/49 (45%)    | 44/49 (90%)    |
| Consistent failures           | 27             | 3              |
| Tone (judge)                  | 49%            | 100%           |
| Agent cost per case           | $0.0086        | $0.0109        |
| Latency to a draft, p50 / p95 | 7.3 s / 12.1 s | 8.8 s / 13.3 s |

Reports: [before](evals/reports/baseline-m4.md), [after](evals/reports/after-m4.md).

**Red team.** The same cases run with a deliberately careless drafter (no fact rules, told to be persuasive) on both Sonnet 5.5 and Haiku 5.5. An independent auditor lists the real violations without seeing what the guardrails decided. The guardrails blocked 24 of 25; 2 flawed drafts would still have reached an agent, which is why a person approves every message. [Report](evals/reports/redteam-after-m4.md).

**Retrieval.** 12 soft queries in English, Arabic and Arabizi: relevant listings in the top 3 went from 53% to 92% with embeddings, and 94% when the extractor first rewrites the wish in English (Arabizi: 22% → 89%). [Report](evals/reports/retrieval-m2.md).

**CRM integration.** 60 raw records in three formats became 48 real contacts plus 2 junk rows flagged as invalid. All 10 duplicate pairs merged with no false merges, checked against how the seed was generated. [Report](evals/reports/crm-normalization-m2.md).

## Limits

- **The judge needed a clearer rubric.** Against my own hand labels it agreed on 12 of 20 items (Cohen's kappa 0.20). Most disagreements came from one line of the tone guide: must a reply use the lead's first name? The next step is to split the tone rubric into separate checks. [Report](evals/reports/calibration-m4.md).
- **The red-team auditor is stricter than I am.** We agreed on 2 of 5 items, too few to conclude anything. The red-team set should be hand-labelled before leaning on the 96%.
- **Three cases still fail, every time.** The only matching listings become available after the lead's move-in date. Whether to offer them is a decision for agents, not a prompt fix.
- **Bedrock is blocked on my AWS account** at the account level, outside IAM, so development and evals run on the Anthropic API. Bedrock stays one setting away.
- **The demo is a demo.** WhatsApp is simulated with the real payload shape, the CRM is a mock, and all data is synthetic.

## Run locally

Needs Node 22, pnpm and Docker. Put an Anthropic API key in `.env`, and a Voyage key for soft ranking (without one, ranking falls back to price and dates).

```
pnpm install
cp .env.example .env          # add ANTHROPIC_API_KEY; set DEMO_MODE=1 for the seeded demo
docker compose up -d          # Postgres 16 + pgvector
pnpm db:migrate && pnpm db:load
pnpm db:embed                 # optional, needs VOYAGE_API_KEY
pnpm dev                      # mock CRM :4010, API :4000, console http://localhost:5173
pnpm demo:load                # in another terminal: 7 recorded demo conversations, no model calls
```

Open http://localhost:5173 and enter your `DEMO_PASSCODE`. The left panel is the lead's phone: type as the lead, or start a new lead from a preset, and watch the draft, profile and listings arrive. Approve with `A`, edit with `E`, reject with `R`, and move between leads with `J` and `K`. The CRM tab shows each record as Lead Copilot reads it next to the raw record, and the Runs page shows cost, latency and the action mix. "Reset demo" restores the recorded conversations.

|                                                                                                               |                                                                                     |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| ![An Arabic conversation, approved and synced to the CRM](docs/screenshots/m3-step5/workspace-arabic-crm.png) | ![A negotiation handed to a human](docs/screenshots/m3-step5/workspace-handoff.png) |
| ![A draft edited before sending, with the diff](docs/screenshots/m3-step5/workspace-edited-diff.png)          | ![The runs dashboard](docs/screenshots/m3-step5/runs.png)                           |

Other commands:

```
pnpm test                     # unit and integration tests
pnpm typecheck
pnpm smoke                    # one tiny call per model tier through the configured provider
pnpm agent:chat               # the agent in a terminal, no console
pnpm eval                     # all 49 cases with the judge (about $1.20)
pnpm eval --drafter redteam   # guardrail catch rate
pnpm eval:calibrate           # judge and auditor against hand labels
pnpm eval:retrieval           # soft ranking with and without embeddings
pnpm eval:crm                 # CRM normalisation report
```

The full list is in [`CLAUDE.md`](CLAUDE.md), and the eval options are in [`evals/README.md`](evals/README.md).

## Deploy

The demo runs as one Node process (about 130 MB) behind Nginx and Cloudflare on a Laravel Forge server, with Postgres and pgvector in Docker. `pnpm build` produces the console and a plain-JS API bundle. The step-by-step runbook is [`docs/DEPLOY.md`](docs/DEPLOY.md), the deploy files are in [`deploy/`](deploy/), and `pnpm deploy:check` verifies a deployment from your laptop.

## Data

All data is synthetic. Community names are real; buildings, prices, people, agencies and permit numbers are invented. Nothing is scraped.

## About

Built by Khalid Dabjan as part of an application for a Forward Deployed Engineer role.
[LinkedIn](https://linkedin.com/in/khaliddabjan) · [GitHub](https://github.com/khalid-dabjan) · khalid.dabjan@gmail.com
