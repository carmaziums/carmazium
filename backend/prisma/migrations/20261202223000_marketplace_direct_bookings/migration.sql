-- Direct booking metadata extends the existing ServiceJob; no parallel account/job system.
CREATE TABLE marketplace_bookings (
    "jobId" TEXT PRIMARY KEY REFERENCES service_jobs(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "holdId" TEXT NOT NULL UNIQUE REFERENCES marketplace_capacity_holds(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    mode TEXT NOT NULL CHECK (mode IN ('INSTANT', 'PROVIDER_CONFIRMED')),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
CREATE TABLE marketplace_booking_events (
    sequence BIGSERIAL PRIMARY KEY,
    "jobId" TEXT NOT NULL REFERENCES marketplace_bookings("jobId") ON DELETE RESTRICT ON UPDATE CASCADE,
    "actorUserId" TEXT REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('REQUESTED', 'CONFIRMED', 'DECLINED', 'CANCELLED', 'EXPIRED')),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- statement-break
CREATE INDEX marketplace_booking_events_job_idx ON marketplace_booking_events ("jobId", sequence DESC);
-- statement-break
ALTER TABLE marketplace_bookings ENABLE ROW LEVEL SECURITY;
-- statement-break
ALTER TABLE marketplace_booking_events ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON marketplace_bookings, marketplace_booking_events FROM PUBLIC;
-- statement-break
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON marketplace_bookings, marketplace_booking_events FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON marketplace_bookings, marketplace_booking_events FROM authenticated; END IF;
END $$;
-- statement-break
CREATE TRIGGER marketplace_booking_immutable BEFORE UPDATE OR DELETE ON marketplace_bookings FOR EACH ROW EXECUTE FUNCTION reject_marketplace_history_change();
-- statement-break
CREATE TRIGGER marketplace_booking_event_immutable BEFORE UPDATE OR DELETE ON marketplace_booking_events FOR EACH ROW EXECUTE FUNCTION reject_marketplace_history_change();
-- statement-break
CREATE FUNCTION prevent_direct_booking_bidding() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_TABLE_NAME = 'service_jobs' THEN
    IF NEW.status::text = 'OPEN' AND EXISTS (SELECT 1 FROM marketplace_bookings WHERE "jobId" = NEW.id) THEN
      RAISE EXCEPTION 'Direct service bookings cannot reopen for bidding' USING ERRCODE='23514';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM marketplace_bookings WHERE "jobId" = NEW."jobId") THEN
      RAISE EXCEPTION 'Direct service bookings do not accept competitive quotes' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
-- statement-break
CREATE TRIGGER service_job_direct_no_reopen BEFORE UPDATE OF status ON service_jobs FOR EACH ROW EXECUTE FUNCTION prevent_direct_booking_bidding();
-- statement-break
CREATE TRIGGER service_quote_direct_no_bidding BEFORE INSERT OR UPDATE ON service_quotes FOR EACH ROW EXECUTE FUNCTION prevent_direct_booking_bidding();
