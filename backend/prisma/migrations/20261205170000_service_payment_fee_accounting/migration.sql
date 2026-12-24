-- Private immutable policy and original processor-fee evidence. No historical backfill.
CREATE TABLE IF NOT EXISTS service_payment_fee_policies (
    "paymentId" TEXT PRIMARY KEY REFERENCES service_payments(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "quotationId" TEXT NOT NULL REFERENCES marketplace_quotation_snapshots(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "acceptanceId" TEXT NOT NULL REFERENCES provider_fee_acceptances(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "allocationVersion" TEXT NOT NULL,
    "testMode" BOOLEAN NOT NULL,
    "approvedFeeSource" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
CREATE INDEX IF NOT EXISTS "service_payment_fee_policies_acceptanceId_idx" ON service_payment_fee_policies ("acceptanceId");
-- statement-break
CREATE INDEX IF NOT EXISTS "service_payment_fee_policies_quotationId_idx" ON service_payment_fee_policies ("quotationId");
-- statement-break
CREATE TABLE IF NOT EXISTS service_payment_fee_evidence (
    "paymentId" TEXT PRIMARY KEY REFERENCES service_payment_fee_policies("paymentId") ON DELETE RESTRICT ON UPDATE CASCADE,
    "checkoutSessionId" TEXT NOT NULL,
    "paymentIntentId" TEXT NOT NULL UNIQUE,
    "chargeId" TEXT NOT NULL UNIQUE,
    "balanceTransactionId" TEXT NOT NULL UNIQUE,
    "grossPence" INTEGER NOT NULL,
    "processingFeePence" INTEGER NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
-- Also validate tables prepared with Prisma in disposable CI.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='service_payment_fee_policies'::regclass AND conname='service_payment_fee_policy_bounds') THEN
  ALTER TABLE service_payment_fee_policies ADD CONSTRAINT service_payment_fee_policy_bounds CHECK (
   "allocationVersion"='provider-processing-2026-12-05-v1' AND
   ("approvedFeeSource" IS NULL OR "approvedFeeSource" IN ('STANDARD_CARD_BALANCE_TRANSACTION','PAYMENT_FEES_REPORT')));
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='service_payment_fee_evidence'::regclass AND conname='service_payment_fee_evidence_bounds') THEN
  ALTER TABLE service_payment_fee_evidence ADD CONSTRAINT service_payment_fee_evidence_bounds CHECK (
   "grossPence">0 AND "processingFeePence">=0 AND
   "checkoutSessionId" ~ '^cs_.+$' AND length("checkoutSessionId")<=255 AND
   "paymentIntentId" ~ '^pi_.+$' AND length("paymentIntentId")<=255 AND
   "chargeId" ~ '^ch_.+$' AND length("chargeId")<=255 AND
   "balanceTransactionId" ~ '^txn_.+$' AND length("balanceTransactionId")<=255);
 END IF;
END $$;
-- statement-break
CREATE OR REPLACE FUNCTION retain_service_payment_fee_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Payment fee history is append-only' USING ERRCODE='23514'; END;
$$;
-- statement-break
CREATE OR REPLACE FUNCTION bind_service_payment_fee_policy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p RECORD; q RECORD; a RECORD; mark JSONB; actual_quote TEXT; quoted_provider TEXT;
BEGIN
 SELECT sp.*, j."agreedAmountPence" AS agreed, j."customerId" AS job_customer, j."contractorId" AS job_contractor
  INTO p FROM service_payments sp JOIN service_jobs j ON j.id=sp."jobId" WHERE sp.id=NEW."paymentId" FOR SHARE OF j,sp;
 SELECT h."quotationId" INTO actual_quote FROM marketplace_bookings b JOIN marketplace_capacity_holds h ON h.id=b."holdId" WHERE b."jobId"=p."jobId";
 SELECT * INTO q FROM marketplace_quotation_snapshots WHERE id=NEW."quotationId";
 SELECT * INTO a FROM provider_fee_acceptances WHERE id=NEW."acceptanceId";
 SELECT c."contractorId" INTO quoted_provider FROM service_offering_revisions r JOIN contractor_capabilities c ON c.id=r."capabilityId" WHERE r.id=q."revisionId";
 mark := q.details->'providerFeePolicy';
 IF p.id IS NULL OR q.id IS NULL OR a.id IS NULL OR actual_quote IS DISTINCT FROM q.id OR
  p.status::text<>'PENDING' OR p."stripeCheckoutSessionId" IS NOT NULL OR p."stripePaymentIntentId" IS NOT NULL OR
  p."stripeTransferId" IS NOT NULL OR p."stripeRefundId" IS NOT NULL OR p."settlementStartedAt" IS NOT NULL OR p."refundAmountPence"<>0 OR
  p."customerId" IS DISTINCT FROM q."customerId" OR p."customerId" IS DISTINCT FROM p.job_customer OR
  p."contractorId" IS DISTINCT FROM quoted_provider OR q.snapshot->>'businessUserId' IS DISTINCT FROM a."actorUserId" OR
  p."contractorId" IS DISTINCT FROM a."contractorId" OR p."contractorId" IS DISTINCT FROM p.job_contractor OR
  p."grossPence" IS DISTINCT FROM p.agreed OR q.snapshot->'price'->>'grossPence' IS DISTINCT FROM p."grossPence"::text OR
  a."acceptedAt">q."createdAt" OR
  mark IS DISTINCT FROM jsonb_build_object('acceptanceId',a.id,'contractorId',a."contractorId",'actorUserId',a."actorUserId",
    'termsVersion',a."policyVersion",'documentSha256',a."documentSha256",
    'acceptedAt',to_char(a."acceptedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'allocationVersion',NEW."allocationVersion") THEN
  RAISE EXCEPTION 'Payment fee policy must match the original uncharged booking and consent' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
-- statement-break
CREATE OR REPLACE FUNCTION bind_service_payment_fee_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p RECORD; policy RECORD;
BEGIN
 SELECT * INTO p FROM service_payments WHERE id=NEW."paymentId" FOR SHARE;
 SELECT * INTO policy FROM service_payment_fee_policies WHERE "paymentId"=NEW."paymentId";
 IF p.id IS NULL OR policy."paymentId" IS NULL OR policy."approvedFeeSource" IS DISTINCT FROM 'STANDARD_CARD_BALANCE_TRANSACTION' OR
  p.status::text NOT IN ('PAID','RELEASED','REFUNDED') OR p."stripeCheckoutSessionId" IS DISTINCT FROM NEW."checkoutSessionId" OR
  p."stripePaymentIntentId" IS DISTINCT FROM NEW."paymentIntentId" OR p."grossPence" IS DISTINCT FROM NEW."grossPence" THEN
  RAISE EXCEPTION 'Processor fee evidence must match the paid policy-bound payment' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
-- statement-break
CREATE OR REPLACE FUNCTION retain_service_payment_fee_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM service_payment_fee_policies WHERE "paymentId"=OLD.id) AND
  (NEW."jobId" IS DISTINCT FROM OLD."jobId" OR NEW."customerId" IS DISTINCT FROM OLD."customerId" OR
   NEW."contractorId" IS DISTINCT FROM OLD."contractorId" OR NEW."grossPence" IS DISTINCT FROM OLD."grossPence") THEN
  RAISE EXCEPTION 'Policy-bound payment identity and gross are immutable' USING ERRCODE='23514';
 END IF;
 IF EXISTS (SELECT 1 FROM service_payment_fee_evidence WHERE "paymentId"=OLD.id) AND
  (NEW."stripeCheckoutSessionId" IS DISTINCT FROM OLD."stripeCheckoutSessionId" OR NEW."stripePaymentIntentId" IS DISTINCT FROM OLD."stripePaymentIntentId") THEN
  RAISE EXCEPTION 'Evidence-bound Stripe payment references are immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
-- statement-break
DROP TRIGGER IF EXISTS service_payment_fee_policies_immutable ON service_payment_fee_policies;
-- statement-break
CREATE TRIGGER service_payment_fee_policies_immutable BEFORE UPDATE OR DELETE ON service_payment_fee_policies FOR EACH ROW EXECUTE FUNCTION retain_service_payment_fee_history();
-- statement-break
DROP TRIGGER IF EXISTS service_payment_fee_policies_binding ON service_payment_fee_policies;
-- statement-break
CREATE TRIGGER service_payment_fee_policies_binding BEFORE INSERT ON service_payment_fee_policies FOR EACH ROW EXECUTE FUNCTION bind_service_payment_fee_policy();
-- statement-break
DROP TRIGGER IF EXISTS service_payment_fee_evidence_immutable ON service_payment_fee_evidence;
-- statement-break
CREATE TRIGGER service_payment_fee_evidence_immutable BEFORE UPDATE OR DELETE ON service_payment_fee_evidence FOR EACH ROW EXECUTE FUNCTION retain_service_payment_fee_history();
-- statement-break
DROP TRIGGER IF EXISTS service_payment_fee_evidence_binding ON service_payment_fee_evidence;
-- statement-break
CREATE TRIGGER service_payment_fee_evidence_binding BEFORE INSERT ON service_payment_fee_evidence FOR EACH ROW EXECUTE FUNCTION bind_service_payment_fee_evidence();
-- statement-break
DROP TRIGGER IF EXISTS service_payments_fee_binding_immutable ON service_payments;
-- statement-break
CREATE TRIGGER service_payments_fee_binding_immutable BEFORE UPDATE ON service_payments FOR EACH ROW EXECUTE FUNCTION retain_service_payment_fee_binding();
-- statement-break
ALTER TABLE service_payment_fee_policies ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE service_payment_fee_evidence ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON service_payment_fee_policies, service_payment_fee_evidence FROM PUBLIC;
-- statement-break
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON service_payment_fee_policies,service_payment_fee_evidence FROM anon; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON service_payment_fee_policies,service_payment_fee_evidence FROM authenticated; END IF;
END $$;
