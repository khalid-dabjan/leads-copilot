# Lead Copilot: Product Spec

## One line

An AI copilot that answers every inbound WhatsApp property lead in minutes, qualifies it, matches it to the agency's own inventory, and writes a clean record into the agency's CRM. A human agent approves every message before it is sent.

## The problem

- Most portal leads in the UAE arrive on WhatsApp, straight to an individual agent's phone.
- Agents juggle dozens of conversations across many listings. Replies are slow or missed, especially outside working hours and when the lead writes in Arabic or mixed language.
- What the lead wants (budget, area, move-in date, financing) lives in chat history, not in the CRM. Owners cannot see response times, drop-off, or which leads were never followed up.
- Agencies use many different CRMs, most of them with inconsistent data.

The cost: slower first responses, fewer viewings, lost commission, and no data for the owner to manage the team.

## Users

| User | What they need |
| --- | --- |
| Agent | A good first reply drafted in seconds, in the lead's language, that they can send with one tap. Matching listings they can trust. No double entry into the CRM. |
| Agency owner / team lead | Every lead answered fast, a clean CRM, visibility into response time and conversion. |
| Property seeker (lead) | A fast, relevant, honest answer. Only real, available listings. |

## Core flow

1. A lead messages the agency on WhatsApp (simulated in the console, same payload shape as the WhatsApp Cloud API).
2. **Extract**: a fast model updates a structured `LeadProfile` from the conversation so far (intent, budget, areas, bedrooms, move-in, financing, buyer type, language).
3. **Decide**: the agent chooses one action: `ask` (missing key info), `recommend` (enough info to match), `propose_viewing`, `handoff` (a human should take over), or `close` (not a fit, spam).
4. **Match**: hard filters in SQL (purpose, budget, bedrooms, community, availability) and semantic ranking with embeddings for soft asks ("near the metro", "quiet", "sea view").
5. **Draft**: a stronger model writes the reply in the lead's language and the agent's tone, citing only listings returned by the inventory tool.
6. **Guardrails**: deterministic checks before the draft reaches the agent (see below). A failing draft is regenerated once, then escalated as a handoff.
7. **Approve**: the agent approves, edits, or rejects the draft in the console. Edits are stored, because the edit rate is a key quality metric.
8. **Sync**: on approval, the lead profile and conversation summary are written into the mock CRM through the CRM adapter (dedupe by normalized phone number).

## Guardrails

- The reply may only mention listings returned by the inventory tool in this turn.
- Every price, size, or bedroom count in the reply must match a cited listing.
- Reply language matches the lead's language (English, Arabic, or Arabizi answered in the language the lead seems most comfortable reading).
- Mandatory handoff triggers: price negotiation or discount requests, legal or contract questions, complaints, abusive messages, requests for a human, and anything the model is unsure about.
- No promises about availability, approvals, or returns on investment.

## Success metrics

Prototype (measured with the eval set):

- Extraction accuracy per field
- Listing match precision (top 3 relevant)
- Invented listings or numbers: target 0
- Correct handoff rate
- Cost per lead conversation and p95 time to first draft

Pilot with a real agency (what we would measure in production):

- Median time to first response
- Lead to viewing rate
- Agent edit rate on drafts (lower is better, falling over time)
- Share of leads with a complete CRM record

## Out of scope for the prototype

Real WhatsApp Business API, authentication, multi-agency tenancy (beyond an `agency_id` column), voice notes, fine-tuning, outbound campaigns.

## Data

All data is synthetic. Listings use real Dubai community names with approximate price ranges; buildings, agents, agencies, people, and permit numbers are invented. Nothing is scraped from any portal.
