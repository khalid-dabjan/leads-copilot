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

## D11. Lead profile patches carry no defaults
In zod 4, `LeadProfile.partial()` still fills missing fields with their defaults, so a patch with only a budget would reset intent, communities and the rest when merged. `LeadProfilePatch` is built from the field schemas with defaults removed. A patch now contains exactly what the extractor learned this turn.

## D12. Run cost from one price table, unknown means zero
`packages/agent/src/llm/pricing.ts` holds Claude API list prices (checked 2026-12-01), including Haiku 5.5's higher tier above 100k prompt tokens and separate 5m/1h cache-write rates. Bedrock sets its own regional prices that we have not verified, so Bedrock model IDs log cost 0 with `priceUnknown: true` until someone checks the AWS page and adds them.

## D13. Guardrail number rules, and the gap we accept
Every price, size and bedroom count in a draft must match a cited listing (rounded forms like "1.2M" or "113k" match within their rounding). Dates, times, phone numbers, quarters, cheque counts, references and street numbers are masked out first and never checked. Profile figures get two exceptions, depending on whether the draft cites listings:
- No listings cited (ask, handoff): prices matching `budgetMinAed`/`budgetMaxAed` and bedroom counts matching `bedroomsMin`/`bedroomsMax` are allowed, so the agent can confirm what it understood ("Are you set on 4 bedrooms?"). Nothing in such a draft can be mistaken for a listing fact. Other numbers are still flagged.
- Listings cited: the strict rule holds. Only the budget may be repeated, and only when budget wording ("budget", "within your", "ميزانية") sits within a few words of it. A profile bedroom count that no cited listing has is flagged. Listing references and inventory building names the lead wrote may be repeated (needed to say "DNC-R-BAR-065 is no longer available").
Remaining gap: a listing priced at exactly the lead's budget with budget wording next to it ("AED 240,000, right at your budget") passes even when the real price differs. The test suite pins this case so a fix shows up as a deliberate change. Closing it needs structure from the drafter (which number refers to which listing), not more regexes.

## D14. Deterministic handoff triggers run twice
Negotiation, legal or contract questions, complaints, abuse and requests for a human are matched with conservative English and Arabic phrase lists on the latest lead message. `turn.ts` runs them right after extraction and overrides the action to `handoff` with the trigger's reason before any drafting, so a model miss cannot produce a reply to a negotiation. The validator runs the same check as a backstop (`missed_handoff`). False positives are acceptable: a human takes over. Weak phrases such as "best price" are left out because spam uses them.

## D15. Inventory tool contract and ranking
The agent depends on `InventoryTools` (`packages/agent/src/tools/tools.ts`), which M2's `mcp-inventory` will implement: `searchListings`, `getListing` (by id or reference, any status, so the agent can say a listing is reserved), `listCommunities` (canonical names for the extractor) and `listBuildings` (for the building-name guardrail). M1 uses an in-memory version over `data/listings.json`.
Search applies hard filters on active listings only, then ranks them (D16). `ListingSearch` gained `moveInDate`, which only affects ranking, alongside `availableBy`, which is a hard filter. Listings with no `availableFrom` (all sales) pass the `availableBy` filter and rank after dated ones on a tie.

## D16. Rentals: a good move-in date beats a small price difference
For a rental, a few thousand dirhams a year matter less to the lead than a gap between their move-in date and the day the unit is free. A unit that frees up two months early means paying double rent or losing it to someone else. So prices within 5% of the cap of each other count as equal (`PRICE_BAND_SHARE`), and within that band the unit available closest to the move-in date wins. Then price closest to the cap, then id.
Bands are anchored at the highest price that survived the filters, not at the cap. Anchored at the cap, the edges fall in arbitrary places: with a 240k cap, 230k and 227k landed in different bands and the December unit beat the one free on the exact move-in date. Anchoring at the best match keeps it and its near neighbours together. Edges still exist further down the list; that is acceptable for a top-3 result.
Fallbacks: no move-in date means band then price; no budget means date then cheapest first; sales have no `availableFrom`, so the date step does nothing for them.

## D17. Structured outputs: a flat extractor schema, and the search built in code
Both model calls use structured outputs (`output_config.format` from the shared zod schema via the SDK helper), and every reply is validated again with the same zod schema. A parse failure or an API error gets one retry, then handoff. 4xx request errors (except 408 and 429) are not retried, since the same request fails again.
The first extractor schema (the nested `ExtractionResult`: a 20-field optional patch plus a mostly nullable search) was rejected by the API: 25 union-typed parameters against a limit of 16, then 33 optional ones against a limit of 24 after making nullables optional, and finally "Schema is too complex" (an undocumented grammar-size limit, after minutes of compiling) even when under both. So the fast model now returns `ExtractorOutput`: flat, every field required, no nulls, with sentinels for "not learned this turn" (-1, "", [], "unknown"). A unit test keeps both sent schemas at zero optional and zero union parameters.
The listing search is no longer written by the model. Code builds it from the merged profile (`buildSearch`), plus three hints the profile does not hold: whether the budget was approximate (allows 10% over), ready or off-plan, and near metro. This also enforces D4 more strictly: purpose, budget, bedrooms and community in the search are exactly what was extracted, and the model has no way to loosen them.

## D18. What one turn does when it cannot simply draft
`runTurn` (`packages/agent/src/turn.ts`) follows the SPEC flow, with these choices where the spec is silent:
- Close (spam, not a lead) produces no draft and no drafter call. Nobody needs to approve a reply to spam.
- The extractor failing twice (after its retry) is a handoff with `low_confidence`, no draft and the profile unchanged. If the model is down, a drafter call would most likely fail too.
- A handoff still gets a short holding message from the drafter, checked by the guardrails. If it fails twice, the turn keeps the original handoff reason (for example `negotiation`) and has no draft; `guardrail_failed` is only used when a non-handoff action loses its draft.
- A listing the lead asks about is looked up with `getListing`. If it is active it comes first; for a viewing request it is the only listing. If it is reserved or unknown, the drafter gets a note ("DNC-R-BAR-065 is no longer available.") and never the listing itself. Alternatives are only searched when the search has a real constraint (community, bedrooms, budget or type), so a bare reference never brings three random listings with it.
- Ready vs off-plan is a preference, not a D4 hard constraint. When that filter alone leaves no results, the search runs once more without it, and the drafter gets the results with a note to present them as alternatives and say whether each is ready or off-plan (with handover). A family asking for a ready villa hears "nothing ready, but this off-plan one hands over in 2027-Q1" instead of nothing. Purpose, budget, bedrooms and community are never relaxed.
- A deterministic handoff trigger overrides every action except a handoff the extractor already chose, including close (D14). Low confidence (below 0.5) also hands off, except for close.

## D21. MCP over stdio, one ranking function, similarity in buckets
- **Transport.** The CLI and eval runner spawn `mcp-inventory` (and later `mcp-crm`) as a child process and talk MCP over stdio. No ports, no auth, and the server dies with its parent. The agent never constructs a client: `createMcpInventory(client)` takes an injected MCP client, so tests run the real server over the SDK's in-memory transport without Postgres. The API (M3) can switch to Streamable HTTP without touching the agent.
- **Contract.** `search_listings` takes `{ search, queryEmbedding }` and returns `{ listings, ranking, rankingNote }`. Tool inputs and outputs are the shared zod schemas on both sides; a server-side failure comes back as an MCP tool error with a readable message, and the CLI and evals fail fast with a setup hint. `--inventory memory` skips Postgres.
- **One ranking.** `rankListings` lives in `packages/shared` and is used by both inventories: SQL applies the hard filters and returns every survivor (a few hundred at most), then the shared function orders them. A parity test runs 200 random searches against both and requires identical results.
- **Similarity in buckets.** With a soft query, the order is price band, then similarity bucket, then move-in date, then price, then id. Scores within `SIMILARITY_BUCKET = 0.05` of the top survivor's score count as equal, the same way price bands work (D16), so a marginally better match does not beat a unit that is free on the lead's move-in date. A clearly better match still wins.

## D19. Embeddings: Voyage voyage-4, behind a provider interface, never on the critical path
Resolves the embedding open question. Bedrock is blocked for our account (D10) and the Anthropic API has no embeddings endpoint, so listings and soft queries are embedded with Voyage `voyage-4` at 1024 dimensions (matches `vector(1024)`), `input_type` "document" for listings and "query" for soft queries.
- **Interface.** `packages/agent/src/embeddings/` mirrors `src/llm/`: `EMBEDDING_PROVIDER=voyage`, `VOYAGE_API_KEY`, `EMBEDDING_MODEL`, optional `VOYAGE_BASE_URL`; plain `fetch`, no SDK. `bedrock` is a named slot that is not implemented. A deterministic hashed bag-of-words embedder serves tests.
- **Model tracking.** `listings.embedding_model` and `embedding_input_hash` (migration 002). Soft ranking is refused, with a `rankingNote`, unless every survivor was embedded by the query's model with 1024 dimensions. `pnpm db:embed` re-embeds missing, other-model or changed-text listings.
- **Never blocking.** Embeddings only rank survivors of the SQL hard filters (D4). Every call times out after 3 s (`EMBED_TIMEOUT_MS`); on a timeout or error the turn logs a failed `embed` RunLog and searches with the default ranking.
- **Cost.** `voyage-4` is in the one price table at $0.06 per million input tokens (list price, checked 2026-12-01; the free tier is not modelled). A query is a few tokens; embedding all 200 listings is about 30k tokens.
- **Rate limits.** Without a payment method, Voyage allows 3 requests and 10K tokens per minute. Offline scripts (`db:embed`, `eval:retrieval`) wait 25 s and retry on a 429 or a timeout, and `db:embed` sends batches of 16 so each call stays well under 3 s. Live turns never wait: they fall back. With these limits, concurrent live turns will often fall back, so add a payment method before a demo (the free tokens still apply).
- **Measured** with `pnpm eval:retrieval` (12 soft queries, voyage-4, Postgres, 2026-12-01): precision@3 53% without embeddings, 92% with; hit@3 83% to 100%. English 67% to 93%, Arabic 58% to 100%, Arabizi 22% to 78%. Arabic and Arabizi queries match English listing text, which a bag-of-words baseline could not do (72% overall, 44% Arabizi). Weakest: Arabizi "mafroosha" (furnished), "gym w pool", and "quiet place overlooking a park", each 67%. Embedding all 200 listings cost about 23k tokens ($0.0014 at list price); a query is 3 to 10 tokens and took a median 1.2 s. Through the extractor (extract.v2 writes softQuery in English), precision@3 is 94%: Arabic and Arabizi wishes arrive as English soft queries, and wishes with a structured field (near metro, pets, furnished) become filters instead. Saved as `evals/reports/retrieval-m2.md`.

## D20. CRM adapter: normalize, merge by phone, confirm by E.164, never lose a field
The mock CRM is deliberately messy (three record shapes, free-text statuses, phones, dates and budgets in many formats). `packages/mcp-crm` hides that behind `CrmAdapter` (`findContact`, `upsertLead`, `addNote`); the agent only sees `CrmLead` and `CrmContact`.
- **Normalize.** Phones to E.164 with `libphonenumber-js` (local numbers read as UAE; "possible but not valid" numbers are kept with a parse issue). Dates from ISO, DD/MM/YYYY (UAE order) and "June 24, 2025". Budgets from "AED 65,000", "115k", "135K/yr", "2.00 mil" and float artifacts like "4150000.0000000005". Area nicknames (DHE, marina, bus. bay) to canonical communities; an unknown area is kept as written with a parse issue. A table maps every free-text status to `CrmLead.status`, keeping the raw value. Values that fail are reported, never guessed.
- **Merge.** Records with the same E.164 number are one contact; the most recently created is primary, empty fields are filled from the others, the rest are `duplicateIds`. When duplicates disagree on the name, the others are kept in `alternateNames` ("Hassan" next to "Hassan Morgan", "عمر خليل" next to "Omar Khalil").
- **Junk.** A contact with no valid phone and no usable name (empty, or only placeholder words like "test" or "n/a") is marked invalid with a reason. It stays in the CRM, is never matched by `findContact`, and is counted separately. On the seed: 60 records, 50 contacts (48 valid, 2 junk), 10 duplicate groups, 2 unparseable phones (`evals/reports/crm-normalization-m2.md`).
- **Find.** The CRM's own search matches digits loosely, so the adapter queries the last 9 digits, reads every page, and keeps only records whose full normalized E.164 equals the target. Two numbers from different countries that share their last 9 digits are different contacts.
- **Upsert.** Patch the primary record if the contact exists, otherwise create it. Status only moves forward (new, contacted, qualified, viewing booked, won); lost is set only explicitly, and a lost lead who comes back is reopened. A name a person typed is never overwritten.
- **Nothing lost.** After a PATCH the adapter reads the record back; any field the record's shape cannot store (for example bedrooms on a Title Case record) goes into a note.
- **Idempotent notes.** Notes the adapter writes end with a marker holding their kind and a content hash. A summary or fields note is added only when it differs from the latest one of its kind, so syncing an unchanged profile twice adds nothing. The M2 summary is deterministic (`summarizeProfile`), not model-written.
- **Sync on approval.** `runTurn` never touches the CRM. The caller syncs after approval (SPEC step 8): `/crm` in the CLI now, the approve endpoint in M3.

## D24. Console: one origin, a restrained design, reviewable states
- **One origin, no CORS.** In development Vite proxies `/api`, `/events` and `/webhooks` to the API; in production the Hono API serves the built console as static files. The browser only ever talks to one origin, so cookies are first-party and there is no CORS configuration to get wrong.
- **Design.** Zinc surfaces, white cards, hairline borders, one accent (teal-700) for primary actions, focus and live highlights. Status colours (from the dataviz status palette) appear only as small dots and labels, always with an icon. Inter for the UI and IBM Plex Sans Arabic for Arabic, both self-hosted; every message and profile value is `dir="auto"`, so Arabic sets right to left. Motion is limited to short fades and a 2 s highlight on profile fields the latest turn changed.
- **Layout for the demo frame (1440x900).** Lead phone (collapsible), conversations grouped by attention (needs review, needs a human, waiting on lead, closed), the thread with the pending draft pinned at the bottom, and a side panel (profile, listings, CRM normalized next to raw, the turn's model calls). The phone is a neutral device, not a messaging app's look; only the webhook payload is WhatsApp-shaped (D7).
- **Arabic with Latin inside.** Replies in Arabic get every Latin run (listing refs, building names) wrapped in Unicode isolates (U+2068 ... U+2069) when they are sent, after the guardrails have checked the clean text (`isolateLatinRuns` in `packages/shared`). Otherwise the bidi algorithm drags colons and hyphens to the wrong side of "Saffron Place" or "DNC-R-JVC-080". The console renders each line with its own direction, decided by the first strong letter outside isolates (Unicode rule P2), because Chrome's `dir="auto"` does not skip isolated text and turns an Arabic line that starts with a ref left to right.
- **Profile panel.** Only fields that matter for the intent (no buyer type or financing for a rental, no cheques or furnishing for a purchase), known ones first, everything unknown in one muted line. Approximate budgets read "About AED 125,000"; `budgetIsApproximate` is stored on the profile, so the search keeps its 10% allowance on later turns too (before, a later turn that did not restate the budget silently dropped it).
- **Chart colours match the workspace**: teal for single series; the action mix uses meaning (teal steps for the agent's replies, amber for handoff, zinc for close), adjacent pairs validated, labels inside, legend and table view.
- **Keyboard first.** A approve, E edit, R reject, J/K next and previous conversation, Esc cancel edit, shown in a hint line under the draft.
- **Charts** follow the dataviz method: stat tiles for headline numbers, a tall segmented bar for the action mix, a one-hue histogram and ranked bars, the validated categorical palette in fixed order, hover tooltips and a table view on every chart.
- **Reviewable states.** Workspace state lives in the URL (`?c=&tab=&edit=&phone=`), so every state can be linked and screenshotted. `pnpm screenshots <step>` drives headless Chrome at 1440x900 and saves PNGs to `docs/screenshots/<step>/`.

## D22. The API runs turns one at a time per conversation, and never loses a message
`apps/api` receives WhatsApp-shaped webhooks, stores messages, runs `runTurn` over MCP, and persists everything the console shows.
- **Idempotent webhook.** Messages are inserted with `ON CONFLICT (wa_message_id) DO NOTHING`; a WhatsApp retry stores nothing and starts no turn. Requests must carry a valid `X-Hub-Signature-256` (HMAC of the raw body with `WHATSAPP_APP_SECRET`); the console's lead simulator will use its session instead (step 3). The webhook answers as soon as messages are stored; turns run in the background.
- **One turn per conversation.** An in-process queue keyed by conversation id, plus `pg_try_advisory_lock` so a second API instance never runs the same conversation at the same time.
- **Coalescing.** Messages that arrive while a turn is running trigger exactly one follow-up turn, which sees all of them. When its draft lands, the older pending draft nobody decided on becomes `superseded`.
- **All or nothing.** A turn's profile, draft row and RunLogs are written in one transaction. Every turn leaves a draft row, including close (`closed`, nothing to send) and failures (a pending handoff with no body, so a human sees it instead of the message silently going unanswered).
- **Startup recovery.** On start the API enqueues every conversation whose latest inbound message has no draft created after it: turns interrupted by a crash or a restart run again. Tested by ending a hung turn's database sessions mid-turn (as a crash would) and recovering with a fresh runner.
- **SSE.** `/events` streams ids only (`message.created`, `turn.started`, `draft.updated`, `profile.updated`, `turn.finished`, `conversation.updated`); the console refetches, so an event can never carry stale data.
- **Attention** (needs review, needs a human, waiting on lead, closed) is derived from the latest non-superseded draft and the last message, not stored.

## D23. Demo access, limits and the approval path
- **Passcode session.** `POST /api/auth/login` with the demo passcode sets an httpOnly, SameSite=Lax cookie (Secure behind HTTPS) signed with HMAC from `SESSION_SECRET`, valid 12 hours. Everything except health, login and the signed webhook needs it. A console session may also post to the webhook without a signature: that is the lead simulator. No user accounts: this is a demo behind one shared passcode.
- **Rate limits** (in-memory sliding windows, per IP via the first `X-Forwarded-For` hop): login 5 per minute, webhook and simulator 20 per minute. At most one turn per conversation every 3 seconds; messages in between coalesce into the next turn.
- **Daily budget.** Before each turn the API sums today's model cost (Dubai calendar day) from `agent_runs`. Past `DEMO_DAILY_BUDGET_USD` (default $2) it stores the message and a pending handoff with the error "Daily demo budget reached" instead of calling the models, so a public demo cannot run up a bill and nobody is left wondering why the agent went quiet.
- **Approve / edit / reject.** Decided once: the status check sits in the UPDATE, so a second decision gets 409. The outbound message and the decision are one transaction. Edited text gets a word diff (jsdiff `diffWords`, which keeps a multi-word change as one run) and an edit ratio (share of characters changed), and the guardrails run on it as warnings that never block. A handoff without a draft is answered through the same edit endpoint. Arabic replies get Latin runs isolated at send time (D24).
- **CRM sync on approval** (SPEC step 8) goes through mcp-crm and is idempotent (D20). It never undoes or fails an approval: an error (with its network cause, e.g. "fetch failed: connect ECONNREFUSED") is stored on the conversation, shown in the console, and retried with `POST /api/conversations/:id/crm/sync`.
- **Turn errors are visible.** A draft row carries the reason a turn did not run normally (budget, inventory down), and the conversation shows it as its attention reason instead of a generic "low confidence".

## D25. The demo is recorded once from real runs, then replayed
- **Why recorded, not generated.** The demo should show what the agent really does, with real costs and latencies on the dashboard, but a visitor should not wait 10 seconds or spend money to see a populated console. `pnpm demo:record` plays `data/demo/scenarios.json` (7 synthetic leads: pending recommendation, multi-turn ending in a viewing proposal, negotiation handoff, Arabic approved, investor edited before sending, Hinglish approved, spam closed) through the real API path with real models, once (about $0.10), and saves every row it produced to `data/demo/demo-state.json`, which is committed.
- **Replay.** `pnpm demo:load` and the console's "Reset demo" delete the agency's conversations and insert the fixture with `jsonb_populate_recordset`, so the fixture follows the schema column for column. Timestamps are shifted per conversation so each ends `endMinutesAgo` before now: the demo always reads as today. The circular message/draft links are restored after both are inserted. Loading twice gives the same state.
- **CRM.** The mock CRM keeps its state in memory, so the load replays the sync for conversations that were synced when recorded (idempotent, D20). With the mock CRM down the conversations still load and the sync shows as failed, with a retry.
- **Guarded.** Recording, loading and the reset endpoint need `DEMO_MODE=1`, because they delete data. Without it the endpoint is a 404 and the console hides the control.
- **Scenarios are tuned to the inventory.** A scenario whose recorded draft did not show what it was meant to show (an investor message without an area got a question instead of a recommendation) was fixed by changing the lead's message, never by editing the recorded output.
- **Screenshots.** `pnpm screenshots` shoots the static mock (fixed data and clock, for design review); `pnpm screenshots:live` shoots the running console with the seeded demo at 1440x900, logging in and driving headless Chrome over the DevTools protocol.

## D26. A blind model judge on its own tier
- **Its own tier.** The judge uses a `judge` tier (`ANTHROPIC_MODEL_JUDGE` / `BEDROCK_MODEL_JUDGE`, default Opus 5.5), never the drafter's `smart` tier. No model grades its own drafts: a model tends to accept its own phrasing and its own blind spots. `loadLlmConfig` refuses a judge that is the same model as `smart`.
- **Blind.** The judge sees the conversation, the lead's name, the reply, the agency tone guide and the case's `judgeCriteria`. It never sees the expected action, profile, listings, description or `failsIf`. `evals/src/judge-input.ts` is the only place a case becomes judge input, and a test checks every case's prompt for leaks.
- **What it decides.** Pass or fail with a one-line reason that quotes the reply, per criterion, plus a tone check against the tone guide and a language check on every draft. It is told to fail when unsure. The criteria must come back one to one, or the call counts as failed.
- **Separate from the validator.** The guardrail validator (D6) is deterministic and blocks drafts; the judge only scores evals and never runs in production. Judge errors are reported as "not judged", never as agent failures.
- **Cost and flakiness.** Judge cost and latency are reported apart from the agent's, so agent numbers stay comparable with M3. Every failing case is rerun twice; a failure is consistent (3/3) or intermittent (1/3, 2/3). Pass rates come from the first run.
- **Checked against people.** `pnpm eval:calibrate` samples judge and auditor verdicts for hand labelling and reports agreement (see D27).

## Open questions
- Arabizi replies: answer in Arabic script or in Arabizi? Default to English plus Arabic script for now, revisit after talking to agents.
