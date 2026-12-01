-- M3: what the API needs to run turns and the console needs to show them (D22).

-- A handoff can have no draft (the agent failed or chose not to write one).
ALTER TABLE drafts ALTER COLUMN body DROP NOT NULL;

-- superseded: a newer turn replaced this pending draft before anyone decided.
-- closed: the agent closed the conversation (spam, not a lead); nothing to send.
ALTER TABLE drafts DROP CONSTRAINT IF EXISTS drafts_status_check;
ALTER TABLE drafts ADD CONSTRAINT drafts_status_check
  CHECK (status IN ('pending', 'approved', 'edited', 'rejected', 'superseded', 'closed'));

ALTER TABLE drafts
  ADD COLUMN IF NOT EXISTS handoff_reason      text,
  ADD COLUMN IF NOT EXISTS reply_language      text,
  ADD COLUMN IF NOT EXISTS turn                jsonb NOT NULL DEFAULT '{}', -- extraction, listings, notes, search info
  ADD COLUMN IF NOT EXISTS inbound_message_id  uuid REFERENCES messages(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS time_to_draft_ms    int,
  ADD COLUMN IF NOT EXISTS cost_usd            numeric(10, 6) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS edit_diff           jsonb,
  ADD COLUMN IF NOT EXISTS edit_ratio          real,
  ADD COLUMN IF NOT EXISTS decided_by          text;

CREATE INDEX IF NOT EXISTS drafts_conversation_idx ON drafts (conversation_id, created_at);

-- Outbound messages sent from a draft point back to it.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS draft_id uuid REFERENCES drafts(id) ON DELETE SET NULL;

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS crm_synced_at     timestamptz,
  ADD COLUMN IF NOT EXISTS crm_sync_error    text,
  ADD COLUMN IF NOT EXISTS crm_status        text,
  ADD COLUMN IF NOT EXISTS last_activity_at  timestamptz NOT NULL DEFAULT now();
