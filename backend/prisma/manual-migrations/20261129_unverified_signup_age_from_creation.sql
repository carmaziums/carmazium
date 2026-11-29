-- Owner requested existing signups older than 30 days be included.
-- Keep activation as an audit timestamp; do not backdate it. No accounts deleted here.
BEGIN;
CREATE OR REPLACE FUNCTION carmazium_maintenance.can_purge_signup(candidate_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
    SELECT EXISTS (
        SELECT 1 FROM auth.users a CROSS JOIN carmazium_maintenance.signup_retention_policy p
        WHERE a.id = candidate_id AND p.enabled AND a.created_at IS NOT NULL
          AND a.created_at + p.retention_days * interval '1 day' <= now()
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
REVOKE ALL ON FUNCTION carmazium_maintenance.can_purge_signup(uuid) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
