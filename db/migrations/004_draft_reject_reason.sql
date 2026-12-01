-- Why the agent rejected a draft (optional), for reviewing the agent's mistakes later.
ALTER TABLE drafts ADD COLUMN IF NOT EXISTS reject_reason text;
