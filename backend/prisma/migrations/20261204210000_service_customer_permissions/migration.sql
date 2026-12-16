-- Explicit customer-side service grants; provider permissions and dealer roles do not confer these rights.
CREATE TABLE service_customer_permissions (
    "staffId" TEXT PRIMARY KEY REFERENCES dealer_staff(id) ON DELETE CASCADE ON UPDATE CASCADE,
    "canBook" BOOLEAN NOT NULL DEFAULT false,
    "canPay" BOOLEAN NOT NULL DEFAULT false,
    revision INTEGER NOT NULL CHECK (revision > 0),
    "membershipUpdatedAt" TIMESTAMP(3) NOT NULL,
    "grantedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (NOT "canPay" OR "canBook")
);
-- statement-break
CREATE TABLE service_customer_permission_events (
    id TEXT PRIMARY KEY,
    "staffId" TEXT NOT NULL,
    "businessOwnerUserId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "canBook" BOOLEAN NOT NULL,
    "canPay" BOOLEAN NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    "membershipUpdatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE ("staffId", revision),
    CHECK (NOT "canPay" OR "canBook")
);
-- statement-break
CREATE INDEX service_customer_permission_events_owner_idx ON service_customer_permission_events ("businessOwnerUserId", "createdAt");
-- statement-break
CREATE FUNCTION retain_service_customer_permission_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Customer permission history is append-only'; END;
$$;
-- statement-break
CREATE TRIGGER service_customer_permission_events_immutable BEFORE UPDATE OR DELETE ON service_customer_permission_events
FOR EACH ROW EXECUTE FUNCTION retain_service_customer_permission_event();
-- statement-break
ALTER TABLE service_customer_permissions ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE service_customer_permission_events ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON service_customer_permissions, service_customer_permission_events FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON service_customer_permissions, service_customer_permission_events FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON service_customer_permissions, service_customer_permission_events FROM authenticated; END IF;
END $$;
-- statement-break
CREATE FUNCTION revoke_service_customer_membership_grants() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prior service_customer_permissions%ROWTYPE; business_owner TEXT;
BEGIN
    SELECT * INTO prior FROM service_customer_permissions WHERE "staffId" = NEW.id FOR UPDATE;
    IF FOUND THEN
        UPDATE service_customer_permissions SET "canBook" = false, "canPay" = false, revision = prior.revision + 1,
            "membershipUpdatedAt" = NEW."updatedAt", "updatedAt" = CURRENT_TIMESTAMP WHERE "staffId" = NEW.id;
        SELECT "userId" INTO business_owner FROM dealer_profiles WHERE id = NEW."dealerProfileId";
        INSERT INTO service_customer_permission_events
            (id, "staffId", "businessOwnerUserId", "actorUserId", "canBook", "canPay", revision, "membershipUpdatedAt")
        VALUES (gen_random_uuid()::text, NEW.id, business_owner, 'system:membership-change', false, false, prior.revision + 1, NEW."updatedAt");
    END IF;
    RETURN NEW;
END;
$$;
-- statement-break
CREATE TRIGGER service_customer_membership_revoke AFTER UPDATE OF "isActive" ON dealer_staff
FOR EACH ROW WHEN (OLD."isActive" IS DISTINCT FROM NEW."isActive")
EXECUTE FUNCTION revoke_service_customer_membership_grants();
