-- Dedicated owner accounts retain the existing ADMIN role. Membership is
-- assigned only by a database operator; there is no public enrollment RPC.
-- This additive migration does not enroll, restore or modify any account.
BEGIN;

CREATE SCHEMA IF NOT EXISTS carmazium_security;
REVOKE ALL ON SCHEMA carmazium_security FROM PUBLIC;

CREATE TABLE carmazium_security.protected_admin_accounts (
    user_id TEXT PRIMARY KEY,
    protected_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 200)
);
COMMENT ON TABLE carmazium_security.protected_admin_accounts IS
    'Operator-owned owner-account protections. No Auth FK/cascade; historical identity protection survives recovery.';
ALTER TABLE carmazium_security.protected_admin_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE carmazium_security.protected_admin_accounts FROM PUBLIC;

-- Auth runs as supabase_auth_admin, which must not administer the registry.
-- SECURITY DEFINER is narrowly required for these trigger-only checks to read
-- the private registry. They use an empty search path and no dynamic SQL.
CREATE FUNCTION carmazium_security.guard_protected_auth_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM carmazium_security.protected_admin_accounts p
        WHERE p.user_id = OLD.id::text
    ) THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Protected owner administrator identity cannot be deleted' USING ERRCODE = '23514';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.deleted_at IS NOT NULL
       OR (NEW.banned_until IS NOT NULL AND NEW.banned_until > CURRENT_TIMESTAMP) THEN
        RAISE EXCEPTION 'Protected owner administrator identity cannot be deactivated or replaced' USING ERRCODE = '23514';
    END IF;
    -- Password/email rotation, confirmation, MFA and session revocation remain
    -- available. Auth request rate limits do not use these guarded fields.
    RETURN NEW;
END;
$$;

CREATE FUNCTION carmazium_security.guard_protected_application_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM carmazium_security.protected_admin_accounts p
        WHERE p.user_id = OLD.id
    ) THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Protected owner administrator account cannot be deleted' USING ERRCODE = '23514';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.role::text <> 'ADMIN'
       OR NEW."deletedAt" IS NOT NULL OR NEW."passwordHash" = 'ACCOUNT_DELETED' THEN
        RAISE EXCEPTION 'Protected owner administrator account cannot be deleted or demoted' USING ERRCODE = '23514';
    END IF;
    -- In particular, do not inhibit loginAttempts/lockoutUntil: temporary
    -- automatic authentication defenses are separate from account removal.
    RETURN NEW;
END;
$$;

CREATE FUNCTION carmazium_security.guard_protected_account_erasure_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM carmazium_security.protected_admin_accounts p
        WHERE p.user_id = NEW."userId"
    ) THEN
        IF TG_OP = 'UPDATE' THEN
            IF OLD."completedAt" IS NOT NULL AND NEW IS NOT DISTINCT FROM OLD THEN
                RETURN NEW;
            END IF;
        END IF;
        RAISE EXCEPTION 'Protected owner administrator account cannot enter account erasure' USING ERRCODE = '23514';
    END IF;
    -- Existing completed history is preserved, but cannot be forged, reopened
    -- or reassigned to a protected owner identity.
    RETURN NEW;
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA carmazium_security FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
            EXECUTE format('REVOKE ALL ON SCHEMA carmazium_security FROM %I', client_role);
            EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA carmazium_security FROM %I', client_role);
            EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA carmazium_security FROM %I', client_role);
        END IF;
    END LOOP;
END;
$$;

CREATE TRIGGER protect_owner_auth_account
BEFORE UPDATE OR DELETE ON auth.users
FOR EACH ROW EXECUTE FUNCTION carmazium_security.guard_protected_auth_account();

CREATE TRIGGER protect_owner_application_account
BEFORE UPDATE OR DELETE ON public.users
FOR EACH ROW EXECUTE FUNCTION carmazium_security.guard_protected_application_account();

CREATE TRIGGER protect_owner_account_erasure_request
BEFORE INSERT OR UPDATE ON public.account_deletion_requests
FOR EACH ROW EXECUTE FUNCTION carmazium_security.guard_protected_account_erasure_request();

COMMIT;
