CREATE TABLE IF NOT EXISTS service_commission_previews (
 number TEXT PRIMARY KEY, "paymentId" TEXT NOT NULL REFERENCES service_payment_fee_evidence("paymentId") ON DELETE RESTRICT ON UPDATE RESTRICT,
 revision INTEGER NOT NULL, "originalNumber" TEXT, kind TEXT NOT NULL, "amountPence" INTEGER NOT NULL,
 "balancePence" INTEGER NOT NULL, "actorId" TEXT NOT NULL, "reviewId" TEXT NOT NULL, snapshot JSONB NOT NULL,
 "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
CREATE UNIQUE INDEX IF NOT EXISTS "service_commission_previews_paymentId_revision_key" ON service_commission_previews("paymentId",revision);
-- statement-break
CREATE OR REPLACE FUNCTION validate_service_commission_preview() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior service_commission_previews%ROWTYPE;
BEGIN
 PERFORM 1 FROM service_payment_fee_policies WHERE "paymentId"=NEW."paymentId" AND "testMode" FOR UPDATE;
 IF NOT FOUND OR NEW.number NOT LIKE 'TEST-%' OR btrim(NEW."actorId")='' OR NEW."reviewId" !~ '^[a-f0-9]{64}$'
    OR NEW."balancePence"<0 OR jsonb_typeof(NEW.snapshot) <> 'object' THEN
   RAISE EXCEPTION 'Invalid sandbox commission record';
 END IF;
 SELECT * INTO prior FROM service_commission_previews WHERE "paymentId"=NEW."paymentId" ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND THEN
   IF NEW.revision<>1 OR NEW.kind<>'INVOICE' OR NEW."originalNumber" IS NOT NULL OR NEW."amountPence"<=0
      OR NEW."balancePence"<>NEW."amountPence" THEN RAISE EXCEPTION 'Invalid original commission'; END IF;
 ELSIF NEW.revision<>prior.revision+1 OR NEW."originalNumber" IS DISTINCT FROM coalesce(prior."originalNumber",prior.number)
    OR NEW."balancePence"<>prior."balancePence"+NEW."amountPence" OR NEW."amountPence"=0
    OR NEW.kind<>(CASE WHEN NEW."amountPence"<0 THEN 'CREDIT' ELSE 'ADDITIONAL_CHARGE' END)
    OR NEW.snapshot->'parties' IS DISTINCT FROM prior.snapshot->'parties' THEN
   RAISE EXCEPTION 'Invalid linked commission adjustment';
 END IF;
 RETURN NEW;
END $$;
-- statement-break
DROP TRIGGER IF EXISTS commission_preview_validate ON service_commission_previews;
-- statement-break
CREATE TRIGGER commission_preview_validate BEFORE INSERT ON service_commission_previews FOR EACH ROW EXECUTE FUNCTION validate_service_commission_preview();
-- statement-break
DROP TRIGGER IF EXISTS commission_preview_immutable ON service_commission_previews;
-- statement-break
CREATE TRIGGER commission_preview_immutable BEFORE UPDATE OR DELETE ON service_commission_previews FOR EACH ROW EXECUTE FUNCTION retain_service_payment_fee_history();
-- statement-break
ALTER TABLE service_commission_previews ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON service_commission_previews FROM PUBLIC;
-- statement-break
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON service_commission_previews FROM anon; END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON service_commission_previews FROM authenticated; END IF;
END $$;
