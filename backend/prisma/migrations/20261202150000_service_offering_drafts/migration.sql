-- Additive private configuration only. Does not publish or migrate legacy jobs.
CREATE TABLE "service_offering_revisions" (
    "id" TEXT PRIMARY KEY,
    "capabilityId" TEXT NOT NULL REFERENCES "contractor_capabilities"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "category" TEXT NOT NULL CHECK ("category" IN ('delivery', 'collection', 'recovery', 'inspection')),
    "revision" INTEGER NOT NULL CHECK ("revision" > 0),
    "configuration" JSONB NOT NULL CHECK (jsonb_typeof("configuration") = 'object' AND octet_length("configuration"::text) <= 131072),
    "createdById" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
CREATE UNIQUE INDEX "service_offering_revisions_capabilityId_category_revision_key"
    ON "service_offering_revisions" ("capabilityId", "category", "revision");
-- statement-break
CREATE INDEX "service_offering_revisions_createdById_idx" ON "service_offering_revisions" ("createdById");
-- statement-break
ALTER TABLE "service_offering_revisions" ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON "service_offering_revisions" FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON "service_offering_revisions" FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON "service_offering_revisions" FROM authenticated; END IF;
END $$;
-- statement-break
CREATE FUNCTION reject_service_offering_revision_change() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'Service offering revisions are append-only' USING ERRCODE = '23514';
END $$;
-- statement-break
CREATE TRIGGER service_offering_revision_immutable BEFORE UPDATE OR DELETE ON "service_offering_revisions"
    FOR EACH ROW EXECUTE FUNCTION reject_service_offering_revision_change();
