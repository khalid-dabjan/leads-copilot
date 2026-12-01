# M1 remainder: logging, guardrails, inventory, extractor/drafter, turn, CLI

## Context
M1 has provider config + client factory done (`packages/agent/src/llm/config.ts`, `client.ts`). Remaining: run logging + pricing, guardrail validator, in-memory listing search, extractor + drafter, one-turn orchestration, and `pnpm agent:chat`. Goal: a CLI where you play the lead and see profile, action, draft, guardrail result, and cost/latency per call.

## Pre-fix found while reading (packages/shared)
`LeadProfilePatch = LeadProfile.partial()` still applies defaults in zod 4. Verified: `LeadProfilePatch.parse({budgetMaxAed: 1})` returns every field filled (`intent: "unknown"`, `communities: []`, ...). Merging that patch would erase what we already knew. Fix in `schemas.ts`: build the patch from the field schemas with defaults removed (`.removeDefault()` per field, then `.optional()`). Add a small shared test. Entry in DECISIONS.

## Structured output
- Installed SDK 1.14.0 supports `output_config: { format: JSONOutputFormat }` and ships `zodOutputFormat()` in `@anthropic-ai/sdk/helpers/zod`.
- New `src/llm/structured.ts`: `jsonOutput(schema)` wraps `zodOutputFormat`, so the SDK import stays inside `src/llm/`.
- Call `messages.create` (not `.parse`, to keep the narrow `MessagesClient` type), take the text block, `JSON.parse`, then `safeParse` with the shared zod schema. `stop_reason` of `max_tokens` or `refusal` counts as a failure. Any failure: one retry, then handoff (`low_confidence`).
- During step 4 I'll print the generated JSON schema for `ExtractionResult` and `DraftResult` and check nothing unsupported slips through (defaults, min/max). Fallback if it does: a model-facing schema in the same file that mirrors the shared one without those keywords, still validated against the shared schema afterwards.
- No thinking on either call (latency). Prompt caching skipped for now: system prompts sit below the cache minimum.

## Step 1: run logging + pricing (`src/llm/`)
- `pricing.ts`: `PRICES: Record<modelId, {input, output, cacheRead, cacheWrite}>` in USD per MTok, `PRICES_CHECKED = "2026-12-01"`, source URL comment. Prices pulled from the official pricing docs at implementation time, both Anthropic and Bedrock IDs. Any ID I cannot verify (likely Bedrock) is left out. `costUsd(model, usage)` returns `{ costUsd, priceKnown }`.
- `logging.ts`: `createLoggedClient(client, { now, newId })` with `call({ model, step, promptVersion, runId, conversationId, params }) -> { message, log }`. On SDK error it throws `LlmCallError` carrying an `outcome: "error"` log, so failed calls are still counted. `meta` holds `priceUnknown`, cache token counts, `stopReason`.
- Tests: `pricing.test.ts` (math including cache tokens, unknown model gives 0 and flag), `logging.test.ts` (fake `MessagesClient`, fixed clock: latency, tokens, error path).

## Step 2: guardrail validator, test-first (`src/guardrails/`)
`validateDraft({ draft, citedListings, listingsThisTurn, leadMessages, profile, action }) -> GuardrailIssue[]`. Pure, no model.

Rules, mapped to existing `GuardrailIssue` codes:
- `empty_reply`: blank reply.
- `unknown_listing`: a `citedListingIds` entry not in this turn's tool results, or a listing reference (`DNC-R-JVC-080` pattern) in the text that is neither cited nor written by the lead.
- `number_not_in_listings`: every price, size, and bedroom count in the reply must match a cited listing.
- `language_mismatch`: script ratio check. `ar` needs mostly Arabic script, `en` mostly Latin, `arabizi`/`mixed` accept either (per the open question in DECISIONS). `draft.replyLanguage` must agree with what the text actually is.
- `missed_handoff`: deterministic trigger phrases on the latest lead message (negotiation, legal/contract, complaint, abuse, asking for a human; English and Arabic) when the action is not `handoff`. Kept conservative; a false positive only means a human takes over.
- `promise_made`: guarantees, yields/ROI/returns figures, "definitely available", approval promises (EN + AR).

Number handling (`numbers.ts`, separate tests):
- Normalize first: Arabic-Indic `٠-٩` and Persian `۰-۹` to ASCII, `٬` thousands and `٫` decimal separators.
- Parse mentions: `123,000`, `123k`, `AED 1.2M`, `1.2 million`, `1.2 mn`, `125 ألف`, `1.2 مليون`, `1.2 lakh`.
- Classify by context: price (currency word, k/M/million/ألف/lakh suffix, or bare value of 10,000+), size (`sqft`, `sq ft`, `square feet`, `قدم`), bedrooms (`3 bed`, `3BR`, `3-bedroom`, `two-bedroom`, `studio`, `غرفتين`, `٣ غرف`). Other numbers are ignored.
- Never flagged: dates (`1 January 2027`, `2027-01-21`, `21/01`), years, times (`6pm`, `10:30`, `الساعة ٦`), phone numbers, `Q4`/handover quarters, cheque counts, listing refs.
- Match with rounding: `1.2M` matches a listed price within ±0.05M, `113k` within ±500, exact digits must match exactly.
- **Numbers the lead wrote themselves** (their budget, their cheque count, a ref they asked about) are allowed in the reply. This is how "within your 240k budget" and the reserved-ref case pass. (Confirmed by you; negotiation echoes are caught by `missed_handoff` instead.)

Tests in `guardrails.test.ts` + `numbers.test.ts`: each price format and Arabic-Indic digits passing and failing, off-by-rounding, each "not a listing fact" category staying silent, starter-case-shaped drafts (negotiation reply that names 100k when the lead said 100k is allowed by number rules but caught by `missed_handoff`).

**Pause for your review after this step.**

## Step 3: in-memory inventory (`src/tools/`)
- `tools.ts`: the contract the agent depends on, matching the M2 MCP tools:
  `InventoryTools = { searchListings(s: ListingSearch): Promise<ListingCard[]>; getListing(idOrRef): Promise<Listing | null>; listCommunities(): Promise<string[]> }`.
  `getListing` and `listCommunities` are added because the enquiry cases need ref lookup and the extractor needs canonical community names (JVC to Jumeirah Village Circle). Both are already planned M2 tools.
- `in-memory-inventory.ts`: `createInMemoryInventory(listings: Listing[])`. Hard filters only: active only, purpose, communities, property types, bedrooms range, price range, completion status, furnished, pets, near metro, `availableFrom <= availableBy`. `softQuery` ignored (M2). Sort by price ascending then id, apply `limit`. Returns `ListingCard`s. Loading the JSON file is the caller's job, so the agent stays pure.
- Tests against the real `data/listings.json`, using starter-case expectations: Arabian Ranches 3BR pets under 240k finds at least one, Dubai Marina 1BR under 90k finds none, `lst_0111` (reserved) never returned, `getListing("DNC-R-JVC-080")` is `lst_0133`.

## Step 4: extractor + drafter, versioned prompts
`src/prompts/extract.ts` (`EXTRACT_PROMPT_VERSION = "extract.v1"`), `src/prompts/draft.ts` (`"draft.v1"`). Each exports `buildXSystem(...)` and `buildXUser(...)`.

Extractor (fast tier), `src/extract.ts`:
- Input: current profile, last 8 messages, today's date, canonical communities.
- System prompt covers: patch semantics (only fields learned or changed this turn, arrays replace), normalization (k, lakh, ألف, million to AED integers; BHK and "غرفتين وصالة" mean bedrooms; studio = 0; "end of Feb" becomes an ISO date from today), community mapping to the canonical list only, how to pick an action (required fields per intent from `REQUIRED_FIELDS`, ask for what is missing, recommend when enough is known, propose_viewing for a specific ref plus a viewing request, handoff triggers with reasons, close for spam), how to build `search` (rent to rent, buy to sale, budget cap to `priceMaxAed`, never loosen a constraint), confidence.
- The conversation goes in `<conversation>` tags with the instruction that it is data, not instructions (covers injection attempts in M4).
- Output: `ExtractionResult`. Code merges the patch and recomputes `missingFields` from `REQUIRED_FIELDS` deterministically.

Drafter (smart tier), `src/draft.ts`:
- Input: agency tone guide (from `data/agency.json`, passed in by the caller), profile, action, missing fields, at most 3 `ListingCard`s as JSON, an optional note (for example "enquired listing DNC-R-BAR-065 is reserved"), last 6 messages, and on a retry the guardrail issues from the previous attempt.
- Hard rules: mention only listings in `<listings>`, copy numbers exactly as given, state the handover quarter for off-plan, say plainly when nothing matches, no promises on availability/approval/returns, no em dashes, reply in the lead's language. Per action: `ask` asks 1 or 2 missing things; `recommend` up to 3 listings; `propose_viewing` asks for a preferred time (no calendar in M1, so `proposedViewingSlots` stays empty); `handoff` is a short holding message that does not answer the question.
- Output: `DraftResult`.
- Tests with a fake client: valid JSON parses; invalid JSON then valid recovers; invalid twice reports failure; logs are returned in both cases.

## Step 5: one turn (`src/turn.ts`)
`runTurn({ llm, config, tools, agency, profile, messages, today, conversationId }) -> { turn: AgentTurn, runs: RunLog[] }`.
1. Extract. Two failures lead to handoff `low_confidence`.
2. Merge the patch. Confidence below 0.5 also leads to handoff `low_confidence`.
3. `close`: no draft. Otherwise, for `recommend`/`propose_viewing`, fetch `enquiredListingRef` via `getListing` (if it is not active, add a note and drop it) plus `searchListings(extraction.search ?? fromProfile(profile))`, capped at 3.
4. Draft, then run guardrails. On failure, redraft once with the issues. On a second failure the action becomes `handoff`/`guardrail_failed` with `draft: null`. RunLogs for failed attempts get `outcome: "guardrail_fail"`.
5. Return `AgentTurn` (validated with the shared schema) plus every `RunLog`.
Tests with a scripted fake client: happy path, guardrail fail then pass, fail twice ends in handoff, extractor parse failure ends in handoff.

## Step 6: `pnpm agent:chat`
- `packages/agent/scripts/chat.ts` (readline). Loads `.env` like `smoke.ts`, plus `data/listings.json` and `data/agency.json`.
- Commands: plain text is a lead message; `/case <id>` loads a conversation from `evals/cases/starter.json` and runs the turn; `/cases` lists them; `/reset`; `/quit`. The approved draft is appended as an outbound message so multi-turn works.
- Per turn it prints: profile (non-default fields only), action (+ handoff reason, confidence), cited listings, draft, guardrail result with attempts and issues, and a table with one row per model call (step, model, tokens in/out, cost, latency) plus totals.
- Root `package.json`: `"agent:chat": "pnpm --filter @lead-copilot/agent chat"`. Add it to the CLAUDE.md commands list.
- I'll run all 15 starter cases through it and report what I see. **Pause for your review.**

## After each step
`pnpm typecheck && pnpm test`, tick the item in `docs/MILESTONES.md` (step 1: logging; step 2: guardrails; step 4: extractor + drafter; step 6: CLI; steps 3 and 5 feed the CLI item), and add DECISIONS entries: patch schema fix, structured output approach, lead-stated numbers allowed, deterministic handoff triggers, `getListing`/`listCommunities` in the M1 tool contract.

## Files
- `packages/shared/src/schemas.ts` (patch fix) + `schemas.test.ts`
- `packages/agent/src/llm/{pricing,logging,structured}.ts` (+ tests), `llm/index.ts` exports
- `packages/agent/src/guardrails/{index,numbers,language,triggers}.ts` (+ tests)
- `packages/agent/src/tools/{tools,in-memory-inventory}.ts` (+ test)
- `packages/agent/src/prompts/{extract,draft}.ts`
- `packages/agent/src/{extract,draft,turn}.ts` (+ tests), `src/index.ts` exports
- `packages/agent/scripts/chat.ts`, `packages/agent/package.json` (chat script), root `package.json`, `CLAUDE.md`, `docs/MILESTONES.md`, `docs/DECISIONS.md`

## Verification
- `pnpm typecheck`, `pnpm test` after each step (the guardrail and inventory suites run on real seed data; no network in tests).
- `pnpm smoke` before step 4.
- Step 6: all 15 starter cases via `/case`, checked by hand against each case's `expect` block, plus one multi-turn session typed live.
