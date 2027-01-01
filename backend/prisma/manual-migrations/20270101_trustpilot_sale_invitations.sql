-- Forward-only completion outbox. The legacy publication table is retained for audit and is not consumed.
-- Keep TRUSTPILOT_AFS_ENABLED=false until this migration and the completion release are verified.
-- No historical event/customer rows are inserted or modified.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
CREATE TABLE IF NOT EXISTS public.trustpilot_sale_invitations (
    "completionKey" text NOT NULL,
    party text NOT NULL CHECK (party IN ('SELLER', 'BUYER')),
    "listingId" text NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE ON UPDATE CASCADE,
    -- Retain the original completion identity if a cancellation deletes the Sale or analytics retention removes its audit.
    -- The worker checks these references and skips missing/replaced records; it never reinterprets them as a new sale.
    "saleId" text,
    "closureEventId" text,
    "userId" text REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE CASCADE,
    -- Guest buyer address is read from the Sale only if this capture fingerprint still matches.
    "recipientEmailHash" text,
    -- Guest account matches are suppression references only, never inferred buyer identities.
    "preferenceUserIds" text[] NOT NULL DEFAULT ARRAY[]::text[]
        CHECK (array_position("preferenceUserIds", NULL) IS NULL),
    state text NOT NULL DEFAULT 'PENDING'
        CHECK (state IN ('PENDING', 'CLAIMED', 'SUBMITTED', 'SKIPPED', 'UNCONFIRMED')),
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "claimedAt" timestamptz,
    "finishedAt" timestamptz,
    reason text,
    "submissionId" text,
    PRIMARY KEY ("completionKey", party),
    CHECK (
        ("saleId" IS NOT NULL AND "closureEventId" IS NULL AND "completionKey" = 'sale:' || "saleId")
        OR ("saleId" IS NULL AND "closureEventId" IS NOT NULL
            AND "completionKey" = 'admin-sold:' || "closureEventId" || ':' || "listingId" AND party = 'SELLER')
    ),
    CHECK (
        ("userId" IS NOT NULL AND "recipientEmailHash" IS NULL AND cardinality("preferenceUserIds") = 0)
        OR (party = 'BUYER' AND "saleId" IS NOT NULL AND "userId" IS NULL
            AND "recipientEmailHash" IS NOT NULL AND "recipientEmailHash" ~ '^[a-f0-9]{64}$')
    )
);
CREATE INDEX IF NOT EXISTS trustpilot_sale_invitations_pending_idx
    ON public.trustpilot_sale_invitations ("createdAt", "completionKey", party) WHERE state = 'PENDING';
CREATE INDEX IF NOT EXISTS trustpilot_sale_invitations_user_idx
    ON public.trustpilot_sale_invitations ("userId");
CREATE INDEX IF NOT EXISTS trustpilot_sale_invitations_sale_idx
    ON public.trustpilot_sale_invitations ("saleId");
ALTER TABLE public.trustpilot_sale_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trustpilot_sale_invitations FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON public.trustpilot_sale_invitations FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON public.trustpilot_sale_invitations FROM authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        REVOKE ALL ON public.trustpilot_sale_invitations FROM service_role;
    END IF;
END $$;
COMMIT;
