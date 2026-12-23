-- Prevent the verified-dealer/primary-role mismatch across API, imports and SQL.
-- Run only after the seven audited legacy records have been reconciled.
-- Statement separators are consumed by disposable PostgreSQL regression tests.
CREATE OR REPLACE FUNCTION public.enforce_verified_dealer_role()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE target_user text;
BEGIN
    IF TG_TABLE_NAME = 'users' THEN target_user := NEW.id;
    ELSE target_user := NEW."userId"; END IF;
    -- Serialize decisions against the same account, including concurrent approval.
    PERFORM 1 FROM public.users WHERE id = target_user FOR UPDATE;
    IF EXISTS (
        SELECT 1 FROM public.users u JOIN public.dealer_profiles d ON d."userId"=u.id
        WHERE u.id=target_user AND u."deletedAt" IS NULL AND d."deletedAt" IS NULL
        AND d."isVerified" AND u.role NOT IN ('DEALER','ADMIN')
    ) THEN
        RAISE EXCEPTION 'Verified dealership must retain dealer access'
            USING ERRCODE = '23514', CONSTRAINT = 'verified_dealer_role_integrity';
    END IF;
    RETURN NEW;
END;
$$;
-- statement-break
REVOKE ALL ON FUNCTION public.enforce_verified_dealer_role() FROM PUBLIC;
-- statement-break
CREATE CONSTRAINT TRIGGER verified_dealer_profile_role_integrity
AFTER INSERT OR UPDATE ON public.dealer_profiles DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.enforce_verified_dealer_role();
-- statement-break
CREATE CONSTRAINT TRIGGER verified_dealer_user_role_integrity
AFTER UPDATE OF role, "deletedAt" ON public.users DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW."deletedAt" IS NULL) EXECUTE FUNCTION public.enforce_verified_dealer_role();
