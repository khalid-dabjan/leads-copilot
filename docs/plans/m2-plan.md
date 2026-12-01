# Pre-M2 fixes + M2: inventory and CRM through MCP

## Context
M1 is done: the agent runs one turn against an in-memory inventory, and `pnpm eval` passes 15/15. M2 moves inventory to Postgres behind `mcp-inventory`, adds soft ranking with Voyage embeddings (your decision), and builds the messy mock CRM, its adapter, and `mcp-crm`. The agent keeps depending only on tool contracts (D5), so the CLI and evals switch from in-memory to MCP with no agent logic changes.

What exists: `db/schema.sql` (listings has `embedding vector(1024)`), docker Postgres running, empty stubs in `packages/mcp-inventory`, `packages/mcp-crm`, `services/mock-crm`. `data/mock-crm-contacts.json` has 60 records in three shapes (snake_case `phone_no`/`lead_status`; Title Case `Mobile`/`Status`; camelCase `phone`/`custom{}`), phones in 5+ formats, three date formats, ~20 free-text statuses, duplicates (e.g. Hassan as `055 462 0595` and `+971-55-4620595`), area aliases (`DHE`, `marina`).

## Step 0: the two small items (before M2)
- `packages/agent/src/prompts/format.ts`: `formatListingForDraft` shows `availableFrom` as "28 February 2027" and the handover as "Q1 2027". Bump to `draft.v4`. Update the prompts test. Run `pnpm eval`, confirm 15/15.
- `docs/MILESTONES.md`: new "Backlog" section with your near-miss alternatives line.

## Step 1: shared contract and database
- **Shared ranking**: move the D16 ranking out of `in-memory-inventory.ts` into `packages/shared/src/ranking.ts` as `rankListings(candidates, search, similarity?)`. Both the in-memory and the SQL inventory call it, so they rank identically by construction.
- **New shared schemas**:
  - `QueryEmbedding {model, vector}`.
  - `SearchListingsInput {search: ListingSearch, queryEmbedding: QueryEmbedding | null}`.
  - `InventorySearchResult {listings: ListingCard[], ranking: "semantic" | "default", rankingNote: string | null}`.
  - `CrmContact`, the normalized contact the adapter returns. It includes `rawStatus` and `duplicateIds`.
- **`InventoryTools.searchListings`** takes `SearchListingsInput` and returns `InventorySearchResult`. Update the in-memory implementation and `turn.ts`, which records the ranking and note in `TurnOutput`.
- **Migrations**: `db/migrations/002_listing_embedding_meta.sql` adds `embedding_model text` and `embedding_input_hash text`. A tiny `pnpm db:migrate` applies numbered files and records them in `schema_migrations`. `schema.sql` stays the baseline, so the running volume needs no reset.
- **`pnpm db:load`**: idempotent upsert of the agency, agents and listings from `data/*.json`. The embedding is kept unless its input text changed.

## Step 2: `mcp-inventory` with SQL hard filters (no embeddings yet)
- **`src/repo.ts`** (porsager `postgres`, parameterized):
  - Every `ListingSearch` hard filter runs in SQL, on active listings only. That returns all survivors (at most a few hundred), then `rankListings` picks the top `limit`.
  - `getListing(idOrRef)`, `listCommunities()`, `listBuildings()`.
- **`src/server.ts`**: an `McpServer` with tools `search_listings`, `get_listing`, `list_communities` and `list_buildings`. Inputs and outputs are the shared zod schemas, and each tool returns `structuredContent` validated on both sides. `src/stdio.ts` is the entry point.
- **Agent side**:
  - `src/tools/mcp-inventory.ts`: `createMcpInventory(client)` implements `InventoryTools` over an injected MCP `Client`, keeping the agent pure.
  - `src/tools/connect.ts`: `connectStdio(...)`, used by the CLI and the eval runner to spawn the server.
- **Tests**:
  - Integration tests against a separate `lead_copilot_test` database (created and migrated by the test setup, then loaded with the seed). They skip with a clear message when Postgres is down.
  - **Parity test**: about 200 seeded random `ListingSearch`es must give identical results from SQL and in-memory.
  - MCP round trip over the SDK's in-memory transport.
- **Switch the CLI and eval** to `--inventory mcp` (the default) or `memory`. `pnpm eval` must stay 15/15 over MCP.

## Step 3: Voyage embeddings and soft ranking (your spec)
- **`packages/agent/src/embeddings/`**, mirroring `src/llm/`:
  - `config.ts`: `EMBEDDING_PROVIDER=voyage`, `VOYAGE_API_KEY`, `EMBEDDING_MODEL=voyage-4`, 1024 dimensions. `bedrock` is a named slot that throws "not implemented yet". Add cases to the config tests.
  - `client.ts`: `EmbeddingProvider.embed(texts, inputType: "document" | "query")`. Voyage is called with plain `fetch` to `POST /v1/embeddings` (`output_dimension: 1024`, `input_type`), so there's no SDK dependency.
  - `fake.ts`: a deterministic hashed bag-of-words provider for tests. A "sea view" query really is closer to "sea view" listings, so ranking tests mean something.
  - `logging.ts`: every embed call becomes a `RunLog` with step `"embed"`. `voyage-4` goes into the one price table in `src/llm/pricing.ts`: $0.06 per million input tokens, list price, checked 2026-12-01; the free tier isn't modeled. An unknown model logs cost 0 with a flag (D12).
- **`pnpm db:embed`**: embeds listings whose embedding is missing, whose model differs, or whose input text changed.
  - Input text: description, view, amenities, community, building, metro and pets.
  - `input_type` is `"document"`, in batches. RunLogs are written to `agent_runs`.
- **Query side**, in `turn.ts`: when `search.softQuery` is set and `TurnDeps.embedder` is provided, embed the query with `input_type: "query"` and log a RunLog. If that call fails, log `outcome: error` and search without the embedding.
- **SQL side**: similarity is computed only for hard-filter survivors (D4), as `1 - (embedding <=> $vec)`.
  - Refuse to soft-rank when any survivor's `embedding_model` is missing or differs from the query model. In that case return `ranking: "default"` with a `rankingNote`; the CLI shows it and it goes into `TurnOutput`.
  - **Ranking with a soft query: band, then similarity, then date, then price, then id.** Price bands still come first (D16). Within a band, the soft ask beats availability date. Tell me if you'd rather have date before similarity.
- **Retrieval eval**: `evals/retrieval/cases.json` has about 10 soft queries in English, Arabic and Arabizi, for example "sea view", "قريب من المترو", "fi gym w pool", "quiet, pets ok".
  - Each case has hard filters plus a relevance predicate over listing fields (view, amenities, near metro, furnished, pets). Relevant ids are computed from the data, so they survive a seed change.
  - The runner rejects a case whose survivors are all relevant or all irrelevant, because it couldn't tell the two rankings apart.
  - `pnpm eval:retrieval` reports hit@3 and precision@3, with and without embeddings, to `evals/reports/retrieval.md`.
- **DECISIONS D19** resolves the embedding open question: Voyage voyage-4 because Bedrock is blocked (D10), the model column, how failures fall back, and the price.
- Update the CLAUDE.md rule to say model access goes through `src/llm/` or `src/embeddings/` only. Add the new variables to `.env.example`, and have `pnpm smoke` also embed one text.
- **Pause for review** with the retrieval numbers.

## Step 4: mock CRM service (`services/mock-crm`)
- `createMockCrm(seedRecords)` returns a Hono app with an in-memory store, served on `:4010` by `pnpm mock-crm`. It's exported so tests can call it with `app.request` and no network.
- **Endpoints**: `GET /contacts?q=&page=`, `GET /contacts/:id`, `POST /contacts`, `PATCH /contacts/:id`, `POST /contacts/:id/notes`.
- **Quirks on purpose**:
  - Records come back raw, in all three shapes.
  - `q` is a substring match on the raw phone and name fields.
  - 20 results per page with `has_more`.
  - New contacts are stored in the camelCase shape.
  - PATCH takes that shape's field names.

## Step 5: CRM adapter and `mcp-crm`
- **`CrmAdapter` interface**: `findContact(phoneE164)`, `upsertLead(CrmLead)`, `addNote(id, text)`. `MockCrmAdapter` takes an injected `fetch`.
  - Phones are normalized with `libphonenumber-js` (a new dependency, default region AE, international leads keep their own code).
  - Dates are parsed from ISO, DD/MM/YYYY (UAE order) and "June 24, 2025".
  - Budgets are parsed from forms like "AED 65,000" and "115k", bedrooms from "1BR", "1 bed" and "1". Area aliases map to canonical communities.
  - A free-text status table maps onto `CrmLead.status`, keeping the raw value.
  - **Dedupe**: records with the same normalized phone merge, the most recent becomes primary, and the others go in `duplicateIds`.
  - **Search**: the adapter queries on the last 9 digits and pages through every result page.
  - **Upsert**: patch if the contact exists, otherwise create. Status only moves forward (new → contacted → qualified → viewing_booked → won; lost is set only explicitly). The summary is added as a note.
- **`mcp-crm` server** (stdio) exposes `find_contact`, `upsert_lead` and `add_note`.
- **Agent side**:
  - `CrmTools` interface.
  - A pure `buildCrmLead(profile, phone, name, lastContactAt)`.
  - A deterministic `summarizeProfile(profile)`. A model-written summary can come later.
  - Per SPEC, the sync happens on approval, done by the caller and never inside `runTurn`.
- **CLI**:
  - `/crm` upserts the current lead and shows the normalized record next to the raw CRM record.
  - `/case` takes the phone from the case; `/phone <e164>` sets it for live chat.
- **Tests**:
  - Every one of the 60 seed records normalizes.
  - The expected number of unique contacts, with the known duplicates merged.
  - The status table, including that status never moves backward.
  - The adapter against the in-process mock CRM, including paging.
- **DECISIONS D20** covers normalization, dedupe and forward-only status. D21 covers the MCP transport (stdio, client injected) and the shared ranking function.

## After each step
Run `pnpm typecheck && pnpm test`, tick the matching M2 item, and run `pnpm eval` after steps 2, 3 and 5 (it must stay 15/15). Add new scripts (`db:migrate`, `db:load`, `db:embed`, `mock-crm`, `eval:retrieval`) to the root `package.json` and CLAUDE.md.

## Decisions for you in this plan
1. With a soft query: band, then similarity, then date (above).
2. `libphonenumber-js` as a new dependency, instead of a hand-written UAE-only normalizer.
3. Numbered SQL migrations, instead of resetting the docker volume.
4. A deterministic profile summary for CRM sync in M2. A model-written one later.

## Verification
- Unit and integration tests, including the SQL/in-memory parity test and an MCP round trip over the in-memory transport.
- `pnpm eval` stays 15/15 with `--inventory mcp`.
- `pnpm eval:retrieval` reports with vs without embeddings.
- `pnpm smoke` covers the Messages tiers and the embedder.
- Manual: `pnpm mock-crm` plus `pnpm agent:chat`, run `/case rent-complete-en-001` then `/crm`. The contact is created once; a second `/crm` patches it rather than duplicating it.
