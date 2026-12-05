-- Extend the original binding checks only for explicitly marked sandbox payments. No backfill.

CREATE OR REPLACE FUNCTION bind_service_payment_fee_policy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p RECORD; q RECORD; a RECORD; mark JSONB; actual_quote TEXT; quoted_provider TEXT; price JSONB; service BIGINT;
BEGIN
 SELECT sp.*, j."platformFeePence" AS job_fee, j."platformFeeRate" AS job_rate, j."contractorAmountPence" AS job_supplier, j."agreedAmountPence" AS agreed, j."customerId" AS job_customer, j."contractorId" AS job_contractor
  INTO p FROM service_payments sp JOIN service_jobs j ON j.id=sp."jobId" WHERE sp.id=NEW."paymentId" FOR SHARE OF j,sp;
 SELECT h."quotationId" INTO actual_quote FROM marketplace_bookings b JOIN marketplace_capacity_holds h ON h.id=b."holdId" WHERE b."jobId"=p."jobId";
 SELECT * INTO q FROM marketplace_quotation_snapshots WHERE id=NEW."quotationId";
 SELECT * INTO a FROM provider_fee_acceptances WHERE id=NEW."acceptanceId";
 SELECT c."contractorId" INTO quoted_provider FROM service_offering_revisions r JOIN contractor_capabilities c ON c.id=r."capabilityId" WHERE r.id=q."revisionId";
 IF NEW."allocationVersion"='CUSTOMER_SERVICE_3_V1' THEN
  mark := q.details->'customerChargeConsent';
  price := q.snapshot->'price';
  service := (price->>'supplierPricePence')::bigint;
  IF NEW."testMode" IS DISTINCT FROM true OR NEW."approvedFeeSource" IS DISTINCT FROM 'STANDARD_CARD_BALANCE_TRANSACTION'
   OR q.details ? 'providerFeePolicy' OR q.details->>'customerChargePolicy' IS DISTINCT FROM NEW."allocationVersion"
   OR a."policyVersion" IS DISTINCT FROM 'customer-service-charge-v1'
   OR a."documentSha256" IS DISTINCT FROM '00f3a79f2846146d87385fd40cef251d171b381ec7c8b7644808f990aeea9f14'
   OR encode(sha256(convert_to(a."documentText",'UTF8')),'hex') IS DISTINCT FROM a."documentSha256"
   OR service IS NULL OR service NOT BETWEEN 1 AND 2147483647
   OR p."grossPence"<30 OR p."grossPence"<>service+(service*3+50)/100
   OR p."platformFeeRate" IS DISTINCT FROM 0.09 OR p."platformFeePence" IS DISTINCT FROM (service*9+50)/100
   OR p."contractorPence" IS DISTINCT FROM service-p."platformFeePence"
   OR p.job_fee IS DISTINCT FROM p."platformFeePence" OR p.job_rate IS DISTINCT FROM p."platformFeeRate"
   OR p.job_supplier IS DISTINCT FROM p."contractorPence"
   OR p."externalDisputeId" IS NOT NULL OR p."originalTransferId" IS NOT NULL OR p."settlementTransferId" IS NOT NULL
   OR p."paidAt" IS NOT NULL OR p."releasedAt" IS NOT NULL OR p."refundedAt" IS NOT NULL
   OR NOT (price @> jsonb_build_object('currency','GBP','customerChargePolicy',NEW."allocationVersion",
       'supplierPricePence',service,'customerServiceChargePence',p."grossPence"-service,
       'grossPence',p."grossPence",'platformFeePence',p."platformFeePence",'contractorPence',p."contractorPence")) THEN
   RAISE EXCEPTION 'Invalid sandbox customer charge binding' USING ERRCODE='23514';
  END IF;
 ELSIF q.details ? 'customerChargePolicy' OR q.details ? 'customerChargeConsent' THEN
  RAISE EXCEPTION 'Customer charge cannot use a historical allocation' USING ERRCODE='23514';
 ELSE
  mark := q.details->'providerFeePolicy';
 END IF;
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
CREATE OR REPLACE FUNCTION retain_customer_charge_split() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM service_payment_fee_policies WHERE "paymentId"=OLD.id AND "allocationVersion"='CUSTOMER_SERVICE_3_V1')
   AND (NEW."platformFeeRate",NEW."platformFeePence",NEW."contractorPence") IS DISTINCT FROM
       (OLD."platformFeeRate",OLD."platformFeePence",OLD."contractorPence") THEN
  RAISE EXCEPTION 'Customer charge split is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
-- statement-break
CREATE OR REPLACE TRIGGER customer_charge_split_immutable BEFORE UPDATE ON service_payments
 FOR EACH ROW EXECUTE FUNCTION retain_customer_charge_split();
-- statement-break
ALTER TABLE service_payment_fee_policies
 DROP CONSTRAINT service_payment_fee_policy_bounds,
 ADD CONSTRAINT service_payment_fee_policy_bounds CHECK (
   ("allocationVersion"='provider-processing-2026-12-05-v1' AND
     ("approvedFeeSource" IS NULL OR "approvedFeeSource" IN ('STANDARD_CARD_BALANCE_TRANSACTION','PAYMENT_FEES_REPORT')))
   OR ("allocationVersion"='CUSTOMER_SERVICE_3_V1' AND "testMode" IS TRUE
       AND "approvedFeeSource" IS NOT DISTINCT FROM 'STANDARD_CARD_BALANCE_TRANSACTION')
 );
