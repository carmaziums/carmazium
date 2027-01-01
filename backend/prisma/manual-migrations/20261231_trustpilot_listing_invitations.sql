-- Additive backend-only outbox. Apply before explicitly enabling TRUSTPILOT_AFS_ENABLED.
-- No historical insert, customer modification, or automatic replay is performed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
CREATE TABLE IF NOT EXISTS public.trustpilot_listing_invitations (
    "listingId" text PRIMARY KEY REFERENCES public.listings(id) ON DELETE CASCADE ON UPDATE CASCADE,
    "userId" text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
    state text NOT NULL DEFAULT 'PENDING'
        CHECK (state IN ('PENDING', 'CLAIMED', 'SUBMITTED', 'SKIPPED', 'UNCONFIRMED')),
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "claimedAt" timestamptz,
    "finishedAt" timestamptz,
    reason text,
    "submissionId" text
);
CREATE INDEX IF NOT EXISTS trustpilot_listing_invitations_pending_idx
    ON public.trustpilot_listing_invitations ("createdAt", "listingId") WHERE state = 'PENDING';
CREATE INDEX IF NOT EXISTS trustpilot_listing_invitations_user_idx
    ON public.trustpilot_listing_invitations ("userId");
ALTER TABLE public.trustpilot_listing_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trustpilot_listing_invitations FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON public.trustpilot_listing_invitations FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON public.trustpilot_listing_invitations FROM authenticated;
    END IF;
END $$;
COMMIT;
