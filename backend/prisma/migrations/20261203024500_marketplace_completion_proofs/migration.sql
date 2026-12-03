-- Existing bookings retain their accepted lifecycle. New bookings explicitly select version 1.
ALTER TABLE marketplace_bookings ADD COLUMN "completionPolicyVersion" INTEGER NOT NULL DEFAULT 0 CHECK ("completionPolicyVersion" IN (0, 1));
-- statement-break
CREATE TABLE marketplace_completion_challenges (
 id TEXT PRIMARY KEY, "jobId" TEXT NOT NULL REFERENCES marketplace_bookings("jobId") ON DELETE RESTRICT,
 "customerId" TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 salt TEXT NOT NULL CHECK (length(salt) = 32), hash TEXT NOT NULL CHECK (length(hash) = 64),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
 "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "revokedAt" TIMESTAMP(3), "consumedAt" TIMESTAMP(3), CHECK ("expiresAt" > "createdAt")
);
-- statement-break
CREATE INDEX marketplace_completion_challenges_job_idx ON marketplace_completion_challenges ("jobId", "createdAt" DESC);
-- statement-break
CREATE UNIQUE INDEX marketplace_completion_one_active_idx ON marketplace_completion_challenges ("jobId") WHERE "revokedAt" IS NULL AND "consumedAt" IS NULL;
-- statement-break
CREATE TABLE marketplace_completion_proofs (
 "jobId" TEXT PRIMARY KEY REFERENCES marketplace_bookings("jobId") ON DELETE RESTRICT,
 "challengeId" TEXT NOT NULL UNIQUE REFERENCES marketplace_completion_challenges(id) ON DELETE RESTRICT,
 "actorUserId" TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 summary TEXT NOT NULL CHECK (length(btrim(summary)) BETWEEN 10 AND 4000),
 "evidenceIds" JSONB NOT NULL CHECK (jsonb_typeof("evidenceIds") = 'array' AND jsonb_array_length("evidenceIds") BETWEEN 1 AND 10),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
ALTER TABLE service_case_entries DROP CONSTRAINT service_case_entries_scope_check;
-- statement-break
ALTER TABLE service_case_entries ADD CONSTRAINT service_case_entries_scope_check CHECK (scope IN ('CAPABILITY', 'DISPUTE', 'COMPLETION'));
-- statement-break
CREATE FUNCTION retain_completion_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD.scope = 'COMPLETION' OR (TG_OP = 'UPDATE' AND NEW.scope = 'COMPLETION') THEN
  RAISE EXCEPTION 'Completion evidence is immutable' USING ERRCODE = '23514';
 END IF;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
-- statement-break
CREATE TRIGGER service_completion_evidence_immutable BEFORE UPDATE OR DELETE ON service_case_entries FOR EACH ROW EXECUTE FUNCTION retain_completion_evidence();
-- statement-break
CREATE TRIGGER marketplace_completion_proof_immutable BEFORE UPDATE OR DELETE ON marketplace_completion_proofs FOR EACH ROW EXECUTE FUNCTION reject_marketplace_history_change();
-- statement-break
ALTER TABLE marketplace_completion_challenges ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE marketplace_completion_proofs ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON marketplace_completion_challenges, marketplace_completion_proofs FROM PUBLIC;
-- statement-break
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON marketplace_completion_challenges, marketplace_completion_proofs FROM anon; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON marketplace_completion_challenges, marketplace_completion_proofs FROM authenticated; END IF;
END $$;

-- statement-break
CREATE FUNCTION guard_completion_evidence_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.scope <> 'COMPLETION' THEN RETURN NEW; END IF;
 PERFORM id FROM service_jobs WHERE id = NEW."entityId" FOR UPDATE;
 IF NOT EXISTS (SELECT 1 FROM service_jobs j JOIN marketplace_bookings b ON b."jobId" = j.id
   JOIN service_payments p ON p."jobId" = j.id
   WHERE j.id = NEW."entityId" AND j.status = 'IN_PROGRESS' AND b."completionPolicyVersion" = 1 AND p.status = 'PAID')
 THEN RAISE EXCEPTION 'Completion evidence requires paid work in progress' USING ERRCODE = '23514'; END IF;
 IF NEW."storagePath" IS NULL OR NEW.kind NOT IN ('PHOTO', 'DOCUMENT')
 THEN RAISE EXCEPTION 'Completion evidence requires a private uploaded file' USING ERRCODE = '23514'; END IF;
 IF (SELECT COUNT(*) FROM service_case_entries WHERE scope = 'COMPLETION' AND "entityId" = NEW."entityId") >= 20
 THEN RAISE EXCEPTION 'Completion evidence limit reached' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END $$;
-- statement-break
CREATE TRIGGER service_completion_evidence_insert_guard BEFORE INSERT ON service_case_entries
 FOR EACH ROW EXECUTE FUNCTION guard_completion_evidence_insert();
