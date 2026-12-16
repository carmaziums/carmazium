CREATE TABLE IF NOT EXISTS supplier_recoveries (
 id TEXT PRIMARY KEY, "paymentId" TEXT NOT NULL REFERENCES service_payment_fee_evidence("paymentId") ON UPDATE RESTRICT ON DELETE RESTRICT,
 "actorId" TEXT NOT NULL, reference TEXT, "amountPence" INTEGER NOT NULL, "cancelsId" TEXT,
 "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
CREATE UNIQUE INDEX IF NOT EXISTS supplier_recoveries_reference_key ON supplier_recoveries(reference);
-- statement-break
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_recoveries_cancelsId_key" ON supplier_recoveries("cancelsId");
-- statement-break
CREATE INDEX IF NOT EXISTS "supplier_recoveries_paymentId_idx" ON supplier_recoveries("paymentId");
-- statement-break
CREATE OR REPLACE FUNCTION validate_supplier_recovery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF btrim(NEW."actorId")='' THEN RAISE EXCEPTION 'Missing administrator'; END IF;
 IF NEW."cancelsId" IS NULL THEN
  IF NEW."amountPence" <= 0 OR NEW.reference IS NULL OR NEW.reference !~ '^[A-Z0-9][A-Z0-9-]{5,63}$' OR NEW.reference ~ '^(TRR?|TXN|CH|RE|DP|PO)-' THEN RAISE EXCEPTION 'Invalid external receipt'; END IF;
 ELSIF NEW.reference IS NOT NULL OR NOT EXISTS (SELECT 1 FROM supplier_recoveries r WHERE r.id=NEW."cancelsId" AND r."paymentId"=NEW."paymentId" AND r."cancelsId" IS NULL AND r."amountPence"=-NEW."amountPence"::bigint) THEN
  RAISE EXCEPTION 'Correction must exactly cancel one receipt on this payment';
 END IF;
 RETURN NEW;
END $$;
-- statement-break
DROP TRIGGER IF EXISTS supplier_recovery_validate ON supplier_recoveries;
-- statement-break
CREATE TRIGGER supplier_recovery_validate BEFORE INSERT ON supplier_recoveries FOR EACH ROW EXECUTE FUNCTION validate_supplier_recovery();
-- statement-break
DROP TRIGGER IF EXISTS supplier_recovery_immutable ON supplier_recoveries;
-- statement-break
CREATE TRIGGER supplier_recovery_immutable BEFORE UPDATE OR DELETE ON supplier_recoveries FOR EACH ROW EXECUTE FUNCTION retain_service_payment_fee_history();
-- statement-break
ALTER TABLE supplier_recoveries ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON supplier_recoveries FROM PUBLIC;
-- statement-break
DO $$ BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON supplier_recoveries FROM anon; END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON supplier_recoveries FROM authenticated; END IF;
END $$;
