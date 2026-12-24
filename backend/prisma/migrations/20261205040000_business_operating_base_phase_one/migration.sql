-- Phase 1: private shared-business operating-base review only.
-- This does not enable BASE_RADIUS, publication, booking or external geocoding.
-- IF NOT EXISTS also supports disposable CI schemas prepared by Prisma db push.
ALTER TABLE dealer_profiles ADD COLUMN IF NOT EXISTS "operatingBaseRevision" INTEGER NOT NULL DEFAULT 0;
-- statement-break
CREATE TABLE IF NOT EXISTS business_operating_base_submissions (
    id TEXT PRIMARY KEY,
    "dealerProfileId" TEXT NOT NULL REFERENCES dealer_profiles(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    revision INTEGER NOT NULL,
    "addressSource" TEXT NOT NULL,
    "sourceAddressHash" TEXT NOT NULL,
    latitude DECIMAL(9,6) NOT NULL,
    longitude DECIMAL(9,6) NOT NULL,
    "accuracyMetres" DECIMAL(6,2) NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "submittedById" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pointSource" TEXT NOT NULL DEFAULT 'FIRST_PARTY_DEVICE',
    "declarationVersion" INTEGER NOT NULL DEFAULT 1,
    "evidencePath" TEXT NOT NULL,
    "evidenceVersion" TEXT NOT NULL,
    UNIQUE ("dealerProfileId", revision)
);
-- statement-break
CREATE TABLE IF NOT EXISTS business_operating_base_reviews (
    id TEXT PRIMARY KEY,
    "submissionId" TEXT NOT NULL UNIQUE REFERENCES business_operating_base_submissions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    decision TEXT NOT NULL,
    "reviewedById" TEXT NOT NULL,
    "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    note TEXT NOT NULL
);
-- statement-break
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'dealer_profiles'::regclass AND conname = 'operating_base_revision_nonnegative') THEN
        ALTER TABLE dealer_profiles ADD CONSTRAINT operating_base_revision_nonnegative CHECK ("operatingBaseRevision" >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_submission_revision') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_submission_revision CHECK (revision > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_address_source') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_address_source CHECK ("addressSource" IN ('BUSINESS_ADDRESS', 'KYC_TRADING_ADDRESS'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_address_hash') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_address_hash CHECK ("sourceAddressHash" ~ '^[a-f0-9]{64}$');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_latitude') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_latitude CHECK (latitude BETWEEN 49 AND 61);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_longitude') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_longitude CHECK (longitude BETWEEN -9 AND 2.5);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_accuracy') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_accuracy CHECK ("accuracyMetres" BETWEEN 1 AND 100);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_point_source') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_point_source CHECK ("pointSource" = 'FIRST_PARTY_DEVICE');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_declaration_version') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_declaration_version CHECK ("declarationVersion" = 1);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_evidence_version') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_evidence_version CHECK ("evidenceVersion" ~ '^[a-f0-9]{64}$');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_private_proof') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_private_proof CHECK ("evidencePath" LIKE "dealerProfileId" || '/proofOfAddress/%');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_submissions'::regclass AND conname = 'operating_base_capture_window') THEN
        ALTER TABLE business_operating_base_submissions ADD CONSTRAINT operating_base_capture_window CHECK ("capturedAt" >= "submittedAt" - INTERVAL '15 minutes' AND "capturedAt" <= "submittedAt" + INTERVAL '30 seconds');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_reviews'::regclass AND conname = 'operating_base_review_decision') THEN
        ALTER TABLE business_operating_base_reviews ADD CONSTRAINT operating_base_review_decision CHECK (decision IN ('APPROVED', 'REJECTED'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'business_operating_base_reviews'::regclass AND conname = 'operating_base_review_note') THEN
        ALTER TABLE business_operating_base_reviews ADD CONSTRAINT operating_base_review_note CHECK (length(btrim(note)) BETWEEN 10 AND 1000);
    END IF;
END $$;
-- statement-break
CREATE OR REPLACE FUNCTION retain_business_operating_base_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Operating-base review history is append-only'; END;
$$;
-- statement-break
CREATE OR REPLACE TRIGGER business_operating_base_submissions_immutable BEFORE UPDATE OR DELETE ON business_operating_base_submissions
FOR EACH ROW EXECUTE FUNCTION retain_business_operating_base_history();
-- statement-break
CREATE OR REPLACE TRIGGER business_operating_base_reviews_immutable BEFORE UPDATE OR DELETE ON business_operating_base_reviews
FOR EACH ROW EXECUTE FUNCTION retain_business_operating_base_history();
-- statement-break
CREATE OR REPLACE FUNCTION invalidate_business_operating_base_profile() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."operatingBaseRevision" < OLD."operatingBaseRevision" THEN
        RAISE EXCEPTION 'Operating-base revision cannot decrease';
    END IF;
    IF OLD."businessAddress" IS DISTINCT FROM NEW."businessAddress"
        OR OLD."userId" IS DISTINCT FROM NEW."userId"
        OR OLD."deletedAt" IS DISTINCT FROM NEW."deletedAt" THEN
        NEW."operatingBaseRevision" := NEW."operatingBaseRevision" + 1;
    END IF;
    RETURN NEW;
END;
$$;
-- statement-break
CREATE OR REPLACE TRIGGER business_operating_base_profile_invalidation BEFORE UPDATE ON dealer_profiles
FOR EACH ROW EXECUTE FUNCTION invalidate_business_operating_base_profile();
-- statement-break
CREATE OR REPLACE FUNCTION invalidate_business_operating_base_kyc() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_business TEXT; new_business TEXT; target_business TEXT;
BEGIN
    IF TG_OP <> 'INSERT' THEN old_business := OLD."dealerProfileId"; END IF;
    IF TG_OP <> 'DELETE' THEN new_business := NEW."dealerProfileId"; END IF;
    IF TG_OP = 'UPDATE' AND OLD."dealerProfileId" IS NOT DISTINCT FROM NEW."dealerProfileId"
        AND OLD."tradingAddress" IS NOT DISTINCT FROM NEW."tradingAddress"
        AND OLD."proofOfAddressPath" IS NOT DISTINCT FROM NEW."proofOfAddressPath"
        -- Track the relevant proof review, including malformed containers.
        -- Other KYC field reviews do not invalidate an unchanged base proof.
        AND (CASE WHEN OLD."documentStatuses" IS NULL OR jsonb_typeof(OLD."documentStatuses") IN ('object', 'null')
            THEN COALESCE(OLD."documentStatuses" -> 'proofOfAddress', 'null'::jsonb)
            ELSE jsonb_build_object('invalidDocumentStatuses', OLD."documentStatuses") END)
        IS NOT DISTINCT FROM
            (CASE WHEN NEW."documentStatuses" IS NULL OR jsonb_typeof(NEW."documentStatuses") IN ('object', 'null')
            THEN COALESCE(NEW."documentStatuses" -> 'proofOfAddress', 'null'::jsonb)
            ELSE jsonb_build_object('invalidDocumentStatuses', NEW."documentStatuses") END) THEN
        RETURN NEW;
    END IF;
    -- One shared-profile lock serializes approval and invalidation. Reassignment
    -- invalidates both businesses in deterministic order, even for identical data.
    FOR target_business IN SELECT DISTINCT value FROM unnest(ARRAY[old_business, new_business]) AS ids(value)
        WHERE value IS NOT NULL ORDER BY value LOOP
        UPDATE dealer_profiles SET "operatingBaseRevision" = "operatingBaseRevision" + 1 WHERE id = target_business;
    END LOOP;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
-- statement-break
CREATE OR REPLACE TRIGGER business_operating_base_kyc_invalidation AFTER INSERT OR UPDATE OR DELETE ON dealer_kycs
FOR EACH ROW EXECUTE FUNCTION invalidate_business_operating_base_kyc();
-- statement-break
ALTER TABLE business_operating_base_submissions ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE business_operating_base_reviews ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON business_operating_base_submissions, business_operating_base_reviews FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON business_operating_base_submissions, business_operating_base_reviews FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON business_operating_base_submissions, business_operating_base_reviews FROM authenticated; END IF;
END $$;
