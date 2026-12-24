-- Private, expiring capacity holds. This does not confirm a booking or enable payment.
CREATE TABLE marketplace_capacity_holds (
    id TEXT PRIMARY KEY,
    "quotationId" TEXT NOT NULL UNIQUE REFERENCES marketplace_quotation_snapshots(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "serviceDate" DATE NOT NULL,
    "startMinute" INTEGER NOT NULL CHECK ("startMinute" BETWEEN 0 AND 1439),
    "endMinute" INTEGER NOT NULL CHECK ("endMinute" > "startMinute" AND "endMinute" <= 1440),
    "capacityLimit" INTEGER NOT NULL CHECK ("capacityLimit" BETWEEN 1 AND 100),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ("expiresAt" > "createdAt")
);
-- statement-break
CREATE INDEX marketplace_capacity_holds_date_expiry_idx ON marketplace_capacity_holds ("serviceDate", "expiresAt");
-- statement-break
CREATE TABLE marketplace_capacity_cancellations (
    "holdId" TEXT PRIMARY KEY REFERENCES marketplace_capacity_holds(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
ALTER TABLE marketplace_capacity_holds ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE marketplace_capacity_cancellations ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON marketplace_capacity_holds, marketplace_capacity_cancellations FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON marketplace_capacity_holds, marketplace_capacity_cancellations FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON marketplace_capacity_holds, marketplace_capacity_cancellations FROM authenticated; END IF;
END $$;
-- statement-break
CREATE TRIGGER marketplace_capacity_hold_immutable BEFORE UPDATE OR DELETE ON marketplace_capacity_holds FOR EACH ROW EXECUTE FUNCTION reject_marketplace_history_change();
-- statement-break
CREATE TRIGGER marketplace_capacity_cancellation_immutable BEFORE UPDATE OR DELETE ON marketplace_capacity_cancellations FOR EACH ROW EXECUTE FUNCTION reject_marketplace_history_change();
