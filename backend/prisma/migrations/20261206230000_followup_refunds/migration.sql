-- The original settlement remains untouched. Each additional approval has its own retry key.
CREATE TABLE IF NOT EXISTS service_followup_refunds (
 id text PRIMARY KEY,
 "paymentId" text NOT NULL REFERENCES service_payment_fee_evidence("paymentId") ON DELETE RESTRICT,
 "jobId" text NOT NULL REFERENCES service_jobs(id) ON DELETE RESTRICT,
 "adminId" text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 "priorPence" integer NOT NULL CHECK ("priorPence">0),
 "previousReversal" text,
 "servicePence" integer NOT NULL CHECK ("servicePence">0),
 outcome text NOT NULL CHECK (outcome IN ('REFUND','PARTIAL_REFUND')),
 status text NOT NULL CHECK (status IN ('STARTED','REQUIRES_RECONCILIATION','SUCCEEDED')),
 approval text NOT NULL UNIQUE,
 "externalReference" text NOT NULL UNIQUE,
 note text NOT NULL, error text,
 "attemptCount" integer NOT NULL DEFAULT 1,
 "createdAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "completedAt" timestamptz(3),
 UNIQUE ("paymentId","priorPence"),
 CHECK ((status='SUCCEEDED' AND "completedAt" IS NOT NULL AND "externalReference" LIKE 're\_%')
     OR (status<>'SUCCEEDED' AND "completedAt" IS NULL AND "externalReference"=approval))
);
-- statement-break
CREATE UNIQUE INDEX IF NOT EXISTS service_followup_open ON service_followup_refunds ("paymentId") WHERE status<>'SUCCEEDED';
-- statement-break
ALTER TABLE service_followup_refunds ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON service_followup_refunds FROM PUBLIC;
-- statement-break
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON service_followup_refunds FROM anon; END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON service_followup_refunds FROM authenticated; END IF;
END $$;
-- statement-break
CREATE OR REPLACE FUNCTION guard_service_followup_refund() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR OLD.status='SUCCEEDED' OR
    (NEW.id,NEW."paymentId",NEW."jobId",NEW."adminId",NEW."priorPence",NEW."previousReversal",NEW."servicePence",NEW.outcome,NEW.approval,NEW."createdAt")
    IS DISTINCT FROM
    (OLD.id,OLD."paymentId",OLD."jobId",OLD."adminId",OLD."priorPence",OLD."previousReversal",OLD."servicePence",OLD.outcome,OLD.approval,OLD."createdAt")
 THEN RAISE EXCEPTION 'Preserve the original refund approval'; END IF;
 RETURN NEW;
END $$;
-- statement-break
CREATE OR REPLACE TRIGGER service_followup_history BEFORE UPDATE OR DELETE ON service_followup_refunds
 FOR EACH ROW EXECUTE FUNCTION guard_service_followup_refund();
