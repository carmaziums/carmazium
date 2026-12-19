-- Apply with the private backend database role. No public API exposure.
BEGIN;
CREATE SCHEMA IF NOT EXISTS carmazium_private;
CREATE TABLE carmazium_private.apple_grants (
    user_id text PRIMARY KEY,
    sealed text NOT NULL,
    retry_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0,
    lease uuid
);
REVOKE ALL ON carmazium_private.apple_grants FROM PUBLIC, anon, authenticated;
ALTER TABLE carmazium_private.apple_grants ENABLE ROW LEVEL SECURITY;
-- No cascading FK. Recovery must survive removal of auth.users.
COMMIT;
