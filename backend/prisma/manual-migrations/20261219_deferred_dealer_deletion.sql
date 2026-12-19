-- The deferred invoker check would otherwise run as supabase_auth_admin
-- after the Auth cleanup trigger returns. Deleted accounts are already
-- excluded by the function. Restoring an account still queues the check.
BEGIN;
DROP TRIGGER verified_dealer_user_role_integrity ON public.users;
CREATE CONSTRAINT TRIGGER verified_dealer_user_role_integrity
AFTER UPDATE OF role, "deletedAt" ON public.users DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (NEW."deletedAt" IS NULL)
EXECUTE FUNCTION public.enforce_verified_dealer_role();
COMMIT;
