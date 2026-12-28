-- The cookie is never persisted. Deleting a guest also erases all of their practice metadata.
CREATE TABLE IF NOT EXISTS riwaq_guest (
  owner_hash char(64) PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS riwaq_guest_expiry ON riwaq_guest (expires_at);

CREATE TABLE IF NOT EXISTS riwaq_session (
  id uuid PRIMARY KEY,
  owner_hash char(64) NOT NULL REFERENCES riwaq_guest(owner_hash) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  report jsonb NOT NULL,
  CHECK (jsonb_typeof(report) = 'object' AND report ->> 'id' = id::text)
);
CREATE INDEX IF NOT EXISTS riwaq_owner_history ON riwaq_session (owner_hash, started_at DESC);
