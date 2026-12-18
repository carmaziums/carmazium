-- Additive/private recovery journal. A request contains only a pseudonymous
-- account ID and execution state, never copied PII or authentication tokens.
-- Deliberately no auth.users FK: Auth removal must not remove retry authority.
CREATE TABLE "public"."account_deletion_requests" (
    "userId" TEXT PRIMARY KEY,
    "phase" TEXT NOT NULL DEFAULT 'STORAGE'
        CHECK ("phase" IN ('STORAGE', 'AUTH', 'DATABASE', 'COMPLETED')),
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "lastFailureCode" TEXT,
    CHECK (("phase" = 'COMPLETED') = ("completedAt" IS NOT NULL)),
    CHECK (("claimToken" IS NULL) = ("leaseUntil" IS NULL))
);
CREATE INDEX "account_deletion_requests_completedAt_nextAttemptAt_idx"
    ON "public"."account_deletion_requests" ("completedAt", "nextAttemptAt");

-- Only the server database role may enqueue, claim or inspect deletion work.
-- There is no client policy, public RPC, or unauthenticated retry endpoint.
ALTER TABLE "public"."account_deletion_requests" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "public"."account_deletion_requests" FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE "public"."account_deletion_requests" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE "public"."account_deletion_requests" FROM authenticated;
    END IF;
END $$;
