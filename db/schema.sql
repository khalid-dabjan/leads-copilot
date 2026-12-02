-- Lead Copilot schema. Loaded automatically by docker-compose on first start.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE agencies (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  tone_guide    text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agents (
  id            text PRIMARY KEY,
  agency_id     text NOT NULL REFERENCES agencies(id),
  name          text NOT NULL,
  languages     text[] NOT NULL DEFAULT '{en}',
  communities   text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE listings (
  id                text PRIMARY KEY,
  agency_id         text NOT NULL REFERENCES agencies(id),
  agent_id          text NOT NULL REFERENCES agents(id),
  reference         text NOT NULL UNIQUE,
  purpose           text NOT NULL CHECK (purpose IN ('rent', 'sale')),
  property_type     text NOT NULL CHECK (property_type IN ('apartment', 'villa', 'townhouse', 'penthouse')),
  community         text NOT NULL,
  building          text NOT NULL,
  bedrooms          int  NOT NULL CHECK (bedrooms >= 0),      -- 0 = studio
  bathrooms         int  NOT NULL,
  size_sqft         int  NOT NULL,
  price_aed         bigint NOT NULL,                          -- yearly rent or sale price
  cheques           int,                                      -- rent only
  furnished         boolean NOT NULL,
  completion_status text NOT NULL CHECK (completion_status IN ('ready', 'off_plan')),
  handover_quarter  text,                                     -- off-plan only, e.g. 2027-Q4
  available_from    date,
  view              text,
  amenities         text[] NOT NULL DEFAULT '{}',
  near_metro        boolean NOT NULL,
  pets_allowed      boolean NOT NULL,
  permit_number     text NOT NULL,
  description       text NOT NULL,
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reserved', 'off_market')),
  embedding         vector(1024)
);

CREATE INDEX listings_filter_idx ON listings (agency_id, purpose, status, community, bedrooms, price_aed);
CREATE INDEX listings_embedding_idx ON listings USING hnsw (embedding vector_cosine_ops);

CREATE TABLE conversations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id      text NOT NULL REFERENCES agencies(id),
  agent_id       text REFERENCES agents(id),
  lead_phone     text NOT NULL,                              -- E.164
  lead_name      text,
  source_listing text REFERENCES listings(id),               -- listing the lead enquired about, if any
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handoff', 'closed')),
  crm_contact_id text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agency_id, lead_phone)
);

CREATE TABLE messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  direction        text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  body             text NOT NULL,
  wa_message_id    text UNIQUE,                              -- idempotency for webhook retries
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages (conversation_id, created_at);

CREATE TABLE lead_profiles (
  conversation_id  uuid PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  profile          jsonb NOT NULL,                           -- LeadProfile (packages/shared)
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE drafts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id    uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  run_id             uuid NOT NULL,
  action             text NOT NULL,
  body               text NOT NULL,
  cited_listing_ids  text[] NOT NULL DEFAULT '{}',
  guardrail_result   jsonb NOT NULL,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'edited', 'rejected')),
  final_body         text,                                   -- what was actually sent, if edited
  decided_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX drafts_pending_idx ON drafts (status, created_at) WHERE status = 'pending';

CREATE TABLE agent_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id           uuid NOT NULL,                            -- one agent turn
  conversation_id  uuid REFERENCES conversations(id) ON DELETE SET NULL,
  step             text NOT NULL,                            -- extract | draft | guard | judge | embed
  model            text NOT NULL,
  prompt_version   text NOT NULL,
  input_tokens     int NOT NULL,
  output_tokens    int NOT NULL,
  cost_usd         numeric(10, 6) NOT NULL,
  latency_ms       int NOT NULL,
  outcome          text NOT NULL,                            -- ok | guardrail_fail | error
  meta             jsonb NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_runs_run_idx ON agent_runs (run_id);
CREATE INDEX agent_runs_created_idx ON agent_runs (created_at);
