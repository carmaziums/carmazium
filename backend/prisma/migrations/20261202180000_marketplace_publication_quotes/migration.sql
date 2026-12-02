-- Additive publication history and private price estimates. No bookings or payments are created.
CREATE TABLE service_offering_publications (
    sequence BIGSERIAL PRIMARY KEY,
    "revisionId" TEXT NOT NULL REFERENCES service_offering_revisions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "actorUserId" TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('PUBLISH', 'PAUSE')),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
CREATE INDEX service_offering_publications_revision_idx ON service_offering_publications ("revisionId", sequence DESC);
-- statement-break
CREATE INDEX service_offering_publications_actor_idx ON service_offering_publications ("actorUserId");
-- statement-break
CREATE TABLE marketplace_quotation_snapshots (
    id TEXT PRIMARY KEY,
    "customerId" TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "revisionId" TEXT NOT NULL REFERENCES service_offering_revisions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object' AND octet_length(snapshot::text) <= 131072),
    details JSONB NOT NULL CHECK (jsonb_typeof(details) = 'object' AND octet_length(details::text) <= 8192),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ("expiresAt" > "createdAt")
);
-- statement-break
CREATE INDEX marketplace_quotation_snapshots_customer_idx ON marketplace_quotation_snapshots ("customerId", "createdAt");
-- statement-break
CREATE INDEX marketplace_quotation_snapshots_revision_idx ON marketplace_quotation_snapshots ("revisionId");
-- statement-break
ALTER TABLE service_offering_publications ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE marketplace_quotation_snapshots ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON service_offering_publications, marketplace_quotation_snapshots FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON service_offering_publications, marketplace_quotation_snapshots FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON service_offering_publications, marketplace_quotation_snapshots FROM authenticated; END IF;
END $$;
-- statement-break
CREATE FUNCTION reject_marketplace_history_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    RAISE EXCEPTION 'Marketplace history is append-only' USING ERRCODE = '23514';
END $$;
-- statement-break
CREATE TRIGGER service_offering_publication_immutable BEFORE UPDATE OR DELETE ON service_offering_publications FOR EACH ROW EXECUTE FUNCTION reject_marketplace_history_change();
-- statement-break
CREATE TRIGGER marketplace_quotation_snapshot_immutable BEFORE UPDATE OR DELETE ON marketplace_quotation_snapshots FOR EACH ROW EXECUTE FUNCTION reject_marketplace_history_change();
