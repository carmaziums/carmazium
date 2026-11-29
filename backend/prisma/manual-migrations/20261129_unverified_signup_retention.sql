-- No accounts are deleted by this migration. Existing signups receive 30 days.
BEGIN;
CREATE SCHEMA IF NOT EXISTS carmazium_maintenance;
REVOKE ALL ON SCHEMA carmazium_maintenance FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE IF NOT EXISTS carmazium_maintenance.signup_retention_policy (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    retention_days integer NOT NULL DEFAULT 30 CHECK (retention_days = 30),
    activated_at timestamptz NOT NULL DEFAULT now(),
    enabled boolean NOT NULL DEFAULT true
);
INSERT INTO carmazium_maintenance.signup_retention_policy(singleton) VALUES (true) ON CONFLICT DO NOTHING;
ALTER TABLE carmazium_maintenance.signup_retention_policy ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS carmazium_maintenance.signup_cleanup_claims (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    claim_token uuid NOT NULL,
    expires_at timestamptz NOT NULL
);
ALTER TABLE carmazium_maintenance.signup_cleanup_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA carmazium_maintenance FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION carmazium_maintenance.can_purge_signup(candidate_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT 1 FROM auth.users a CROSS JOIN carmazium_maintenance.signup_retention_policy p
        WHERE a.id = candidate_id AND p.enabled AND a.created_at IS NOT NULL
          AND greatest(a.created_at, p.activated_at) + p.retention_days * interval '1 day' <= now()
          AND a.email IS NOT NULL AND a.email <> ''
          AND a.email_confirmed_at IS NULL AND a.phone_confirmed_at IS NULL
          AND a.last_sign_in_at IS NULL AND a.invited_at IS NULL
          AND a.deleted_at IS NULL AND NOT coalesce(a.is_anonymous, false)
          AND a.banned_until IS NULL
          AND a.raw_app_meta_data->>'provider' = 'email'
          AND coalesce(upper(a.raw_app_meta_data->>'role'), '') NOT IN ('ADMIN', 'SUPER_ADMIN')
          AND NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = a.id AND i.provider <> 'email')
          AND NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id = a.id)
          -- Profiles are evidence of onboarding/activity; preserve commercial history.
          AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = a.id::text OR lower(u.email) = lower(a.email))
          AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.owner_id = a.id::text OR o.owner = a.id)
    );
$$;
CREATE OR REPLACE FUNCTION carmazium_maintenance.expired_signups(batch_limit integer DEFAULT 250)
RETURNS TABLE(id uuid) LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
    SELECT a.id FROM auth.users a WHERE a.email_confirmed_at IS NULL
      AND carmazium_maintenance.can_purge_signup(a.id)
    ORDER BY a.created_at, a.id LIMIT least(greatest(batch_limit, 0), 250);
$$;
CREATE OR REPLACE FUNCTION carmazium_maintenance.claim_signup(candidate_id uuid, token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    PERFORM 1 FROM auth.users WHERE id = candidate_id FOR UPDATE;
    IF NOT FOUND OR NOT carmazium_maintenance.can_purge_signup(candidate_id) THEN RETURN false; END IF;
    INSERT INTO carmazium_maintenance.signup_cleanup_claims(user_id, claim_token, expires_at)
    VALUES (candidate_id, token, now() + interval '5 minutes')
    ON CONFLICT (user_id) DO UPDATE SET claim_token = EXCLUDED.claim_token, expires_at = EXCLUDED.expires_at
    WHERE signup_cleanup_claims.expires_at < now();
    RETURN FOUND;
END;
$$;
-- Auth Admin performs deletion. OLD is the locked latest row even if a DELETE
-- waited for simultaneous verification. The guard affects only claimed signups.
-- SECURITY DEFINER is necessary for Auth's internal role to read private policy;
-- this trigger has no public execute permission and returns no customer data.
CREATE OR REPLACE FUNCTION carmazium_maintenance.guard_claimed_signup_deletion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE claim_expiry timestamptz;
BEGIN
    SELECT expires_at INTO claim_expiry FROM carmazium_maintenance.signup_cleanup_claims WHERE user_id = OLD.id;
    IF FOUND AND (
        claim_expiry <= now() OR OLD.email_confirmed_at IS NOT NULL OR OLD.phone_confirmed_at IS NOT NULL
        OR OLD.last_sign_in_at IS NOT NULL OR NOT carmazium_maintenance.can_purge_signup(OLD.id)
    ) THEN
        RAISE EXCEPTION 'Signup is no longer eligible for automatic cleanup' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA carmazium_maintenance FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS carmazium_guard_claimed_signup_deletion ON auth.users;
CREATE TRIGGER carmazium_guard_claimed_signup_deletion BEFORE DELETE ON auth.users
FOR EACH ROW EXECUTE FUNCTION carmazium_maintenance.guard_claimed_signup_deletion();
COMMIT;
