-- Private explicit withdrawal authority only. No radius/publication enablement.
-- Also supports disposable Prisma db-push schemas.
CREATE UNIQUE INDEX IF NOT EXISTS operating_base_submission_id_revision ON business_operating_base_submissions (id, revision);
-- statement-break
CREATE TABLE IF NOT EXISTS business_operating_base_withdrawals (
    id TEXT PRIMARY KEY,
    "submissionId" TEXT NOT NULL UNIQUE,
    "submissionRevision" INTEGER NOT NULL,
    "revokedRevision" INTEGER NOT NULL,
    "expectedReviewVersion" TEXT NOT NULL,
    "withdrawnById" TEXT NOT NULL,
    "withdrawnAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reason TEXT NOT NULL,
    UNIQUE ("submissionId", "submissionRevision"),
    CONSTRAINT operating_base_withdrawal_submission_revision_fkey
        FOREIGN KEY ("submissionId", "submissionRevision")
        REFERENCES business_operating_base_submissions(id, revision) ON DELETE RESTRICT ON UPDATE CASCADE
);
-- statement-break
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_withdrawals'::regclass AND conname = 'operating_base_withdrawal_revision') THEN
        ALTER TABLE business_operating_base_withdrawals ADD CONSTRAINT operating_base_withdrawal_revision
            CHECK ("submissionRevision" > 0 AND "revokedRevision" > "submissionRevision");
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_withdrawals'::regclass AND conname = 'operating_base_withdrawal_version') THEN
        ALTER TABLE business_operating_base_withdrawals ADD CONSTRAINT operating_base_withdrawal_version
            CHECK ("expectedReviewVersion" ~ '^[a-f0-9]{64}$');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_withdrawals'::regclass AND conname = 'operating_base_withdrawal_reason') THEN
        ALTER TABLE business_operating_base_withdrawals ADD CONSTRAINT operating_base_withdrawal_reason
            CHECK (length(btrim(reason)) BETWEEN 10 AND 1000);
    END IF;
END $$;
-- statement-break
CREATE OR REPLACE TRIGGER business_operating_base_withdrawals_immutable
BEFORE UPDATE OR DELETE ON business_operating_base_withdrawals
FOR EACH ROW EXECUTE FUNCTION retain_business_operating_base_history();
-- statement-break
ALTER TABLE business_operating_base_withdrawals ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON business_operating_base_withdrawals FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON business_operating_base_withdrawals FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON business_operating_base_withdrawals FROM authenticated; END IF;
END $$;
