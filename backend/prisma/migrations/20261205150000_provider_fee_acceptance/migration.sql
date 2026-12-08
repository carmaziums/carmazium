-- Explicit owner acknowledgement only. No historical price, payment or publication change.
CREATE TABLE IF NOT EXISTS provider_fee_acceptances (
    id TEXT PRIMARY KEY,
    "contractorId" TEXT NOT NULL REFERENCES contractor_profiles(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "actorUserId" TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "policyVersion" TEXT NOT NULL CHECK (length("policyVersion") BETWEEN 1 AND 100),
    "documentSha256" TEXT NOT NULL CHECK ("documentSha256" ~ '^[a-f0-9]{64}$'),
    "documentText" TEXT NOT NULL CHECK (octet_length("documentText") BETWEEN 1 AND 16384),
    channel TEXT NOT NULL CHECK (channel IN ('WEB', 'NATIVE')),
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "provider_fee_acceptances_contractorId_policyVersion_key" UNIQUE ("contractorId", "policyVersion")
);
-- statement-break
CREATE INDEX IF NOT EXISTS "provider_fee_acceptances_actorUserId_idx" ON provider_fee_acceptances ("actorUserId");
-- statement-break
CREATE OR REPLACE FUNCTION retain_provider_fee_acceptance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Provider fee acceptances are append-only' USING ERRCODE = '23514'; END;
$$;
-- statement-break
DROP TRIGGER IF EXISTS provider_fee_acceptances_immutable ON provider_fee_acceptances;
-- statement-break
CREATE TRIGGER provider_fee_acceptances_immutable BEFORE UPDATE OR DELETE ON provider_fee_acceptances
FOR EACH ROW EXECUTE FUNCTION retain_provider_fee_acceptance();
-- statement-break
CREATE OR REPLACE FUNCTION bind_provider_fee_acceptance_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_id TEXT;
BEGIN
    SELECT p."userId" INTO owner_id FROM contractor_profiles p JOIN users u ON u.id = p."userId"
        JOIN dealer_profiles b ON b."userId" = u.id
        WHERE p.id = NEW."contractorId" AND p."deletedAt" IS NULL AND u."deletedAt" IS NULL
            AND b."deletedAt" IS NULL AND u."isEmailVerified" = true FOR SHARE OF p, u, b;
    IF owner_id IS NULL OR owner_id IS DISTINCT FROM NEW."actorUserId" THEN
        RAISE EXCEPTION 'Provider fee acceptance must be made by its current owner' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
-- statement-break
DROP TRIGGER IF EXISTS provider_fee_acceptances_owner ON provider_fee_acceptances;
-- statement-break
CREATE TRIGGER provider_fee_acceptances_owner BEFORE INSERT ON provider_fee_acceptances
FOR EACH ROW EXECUTE FUNCTION bind_provider_fee_acceptance_owner();
-- statement-break
ALTER TABLE provider_fee_acceptances ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON provider_fee_acceptances FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON provider_fee_acceptances FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON provider_fee_acceptances FROM authenticated; END IF;
END $$;

-- statement-break
-- Also install bounds on a schema prepared by Prisma db push in disposable tests.
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'provider_fee_acceptances'::regclass AND conname = 'provider_fee_acceptance_document_bounds') THEN
        ALTER TABLE provider_fee_acceptances ADD CONSTRAINT provider_fee_acceptance_document_bounds
        CHECK (length("policyVersion") >= 1 AND length("policyVersion") <= 100 AND "documentSha256" ~ '^[a-f0-9]{64}$'
            AND octet_length("documentText") BETWEEN 1 AND 16384 AND channel IN ('WEB', 'NATIVE'));
    END IF;
END $$;
