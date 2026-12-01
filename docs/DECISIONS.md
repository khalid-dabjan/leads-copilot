# Decisions Log

Short records of choices and the tradeoffs behind them. Add new entries at the bottom.

## D1. TypeScript end to end
One language across API, agent, MCP servers, console, and evals. Shared zod schemas remove a whole class of contract bugs between the agent and the UI.

## D2. Human approval on every outbound message
Agents and owners will not trust an AI that writes to their clients unsupervised on day one. Approval also produces the most useful signal we have: the edit rate. Auto-send for low-risk actions (for example, a first acknowledgement) can come later, per agency, once the edit rate is low.

## D3. Two model tiers
Extraction runs on every message and needs structure, not prose, so it uses the fast tier. Drafting needs tone and good Arabic, so it uses the smart tier. This keeps cost per conversation low without hurting reply quality.

## D4. Hard filters in SQL, soft ranking with embeddings
Budget, bedrooms, purpose, and community are constraints, not preferences. Putting them in a vector search returns "close enough" listings that break trust. SQL filters first, then rank the survivors by semantic similarity for soft asks.

## D5. MCP for inventory and CRM
The agent depends on tool contracts, not on a specific CRM. Onboarding a new agency means writing an adapter behind `mcp-crm`, while the agent, prompts, and evals stay the same. This is the line between per-customer work and platform.

## D6. Deterministic guardrails after generation
Prompts reduce mistakes, they do not prevent them. A validator checks every draft: cited listing ids exist, numbers in the text match cited listings, language matches, handoff triggers are respected. One regeneration, then handoff.

## D7. Simulated WhatsApp with the real payload shape
Setting up the WhatsApp Business API costs days and adds nothing to the evaluation of the idea. The webhook accepts the Cloud API payload format so the real channel is an adapter swap.

## D8. Own run logging instead of a tracing vendor
An `agent_runs` table and a small dashboard are enough for the prototype and make the cost and latency story visible in the demo. Exporting to OpenTelemetry or a tracing vendor is a later step.

## D9. Synthetic data only
No scraping. Real community names with approximate prices make the demo believable; everything else is invented and labeled as such.

## D10. Develop on the Anthropic API, keep Bedrock one config switch away
Our AWS account returns "not available for this account" for every Anthropic model on Bedrock, including the playground. AWS documents this as an account-level restriction that IAM and model access settings cannot fix, so it needs a support case. Rather than wait, development and evals run on the Anthropic API. Both providers serve the same Messages API, so the agent depends on one `MessagesClient` type and asks for model tiers, not IDs. `loadLlmConfig()` rejects model IDs meant for the other provider, and unit tests cover both paths. Switching is `LLM_PROVIDER=bedrock` plus a smoke test.
Lesson for real deployments: Bedrock access for a new account or workload can be gated outside IAM. Check it in week one, not the day before launch.

## Open questions
- Embedding model: Cohere multilingual vs Titan Text Embeddings v2 on Bedrock. Decide with a quick retrieval eval on Arabic and Arabizi soft queries in M2. Both support 1024 dimensions.
- Arabizi replies: answer in Arabic script or in Arabizi? Default to English plus Arabic script for now, revisit after talking to agents.
