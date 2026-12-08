-- Separate actor history preserves booking lifecycle semantics and canonical payment identity.
CREATE TABLE service_customer_action_events (
    id TEXT PRIMARY KEY,
    "businessOwnerUserId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "grantRevision" INTEGER NOT NULL CHECK ("grantRevision" > 0),
    action TEXT NOT NULL CHECK (action IN ('QUOTATION_CREATED','CAPACITY_HELD','CAPACITY_CANCELLED','BOOKING_CREATED','BOOKING_CANCELLED','CHECKOUT_REQUESTED')),
    "resourceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
CREATE INDEX service_customer_action_events_business_idx ON service_customer_action_events ("businessOwnerUserId", "createdAt");
-- statement-break
CREATE FUNCTION retain_service_customer_action_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Customer action history is append-only'; END;
$$;
-- statement-break
CREATE TRIGGER service_customer_action_events_immutable BEFORE UPDATE OR DELETE ON service_customer_action_events
FOR EACH ROW EXECUTE FUNCTION retain_service_customer_action_event();
-- statement-break
ALTER TABLE service_customer_action_events ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON service_customer_action_events FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON service_customer_action_events FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON service_customer_action_events FROM authenticated; END IF;
END $$;
