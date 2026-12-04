-- Phase One is additive and default-off. No receipt backfill, keys or access changes.
-- A state row is created only by an authorised live Phase One read.
CREATE TABLE public.simpledms_observation_states (
  "auctionId" TEXT PRIMARY KEY REFERENCES public.auctions(id) ON DELETE CASCADE,
  "runStart" TIMESTAMP(3) NOT NULL,
  "runListingId" TEXT NOT NULL,
  "runId" UUID NOT NULL DEFAULT gen_random_uuid(),
  "observationId" UUID NOT NULL DEFAULT gen_random_uuid(),
  "currentBidGbp" DECIMAL(12,2),
  "currentBidUpdatedAt" TIMESTAMP(3),
  "outcomeId" UUID NOT NULL DEFAULT gen_random_uuid(),
  "outcomeRevision" BIGINT NOT NULL DEFAULT 0 CHECK ("outcomeRevision">=0),
  "outcomeSignature" TEXT NOT NULL DEFAULT '',
  "outcomeStatus" TEXT NOT NULL DEFAULT 'UNKNOWN',
  "outcomeSourceUpdatedAt" TIMESTAMP(3),
  "outcomeEvidenceBasis" TEXT NOT NULL DEFAULT 'NOT_SUPPLIED'
);
ALTER TABLE public.simpledms_observation_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.simpledms_observation_states FROM PUBLIC, anon, authenticated;

-- Only already tracked auctions are touched by ordinary source writes.
-- The row lock serialises changes; UUIDs survive process restarts and cannot
-- reveal bid/account identifiers. Amount-return transitions receive new IDs.
CREATE FUNCTION public.simpledms_refresh_bid_state(p_listing TEXT, p_source_time TIMESTAMP DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a RECORD; s RECORD; highest NUMERIC(12,2);
BEGIN
  SELECT id, "startTime", "endTime" INTO a FROM public.auctions WHERE "listingId" = p_listing;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO s FROM public.simpledms_observation_states WHERE "auctionId"=a.id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF s."runStart" IS DISTINCT FROM a."startTime" OR s."runListingId" IS DISTINCT FROM p_listing THEN
    UPDATE public.simpledms_observation_states SET
      "runStart"=a."startTime", "runListingId"=p_listing, "runId"=gen_random_uuid(),
      "observationId"=gen_random_uuid(), "currentBidGbp"=NULL, "currentBidUpdatedAt"=NULL,
      "outcomeId"=gen_random_uuid(), "outcomeRevision"=0, "outcomeSignature"='', "outcomeStatus"='UNKNOWN',
      "outcomeSourceUpdatedAt"=NULL, "outcomeEvidenceBasis"='NOT_SUPPLIED'
      WHERE "auctionId"=a.id;
    SELECT * INTO s FROM public.simpledms_observation_states WHERE "auctionId"=a.id;
    -- A reset is not a new bid or evidence of an earlier bid-change time.
    p_source_time := NULL;
  END IF;
  SELECT max(amount) INTO highest FROM public.bids
    WHERE "listingId"=p_listing AND "createdAt">=a."startTime"
      AND "createdAt"<=LEAST(clock_timestamp() AT TIME ZONE 'UTC',a."endTime")
      AND "deletedAt" IS NULL AND "cancelledAt" IS NULL AND "archivedAt" IS NULL;
  IF highest IS DISTINCT FROM s."currentBidGbp" THEN
    UPDATE public.simpledms_observation_states SET
      "currentBidGbp"=highest, "observationId"=gen_random_uuid(),
      "currentBidUpdatedAt"=p_source_time WHERE "auctionId"=a.id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.simpledms_refresh_bid_state(TEXT,TIMESTAMP) FROM PUBLIC, anon, authenticated;

-- Initial capture reports no invented historical source-change timestamp.
CREATE FUNCTION public.simpledms_track_live_run(p_auction TEXT)
RETURNS SETOF public.simpledms_observation_states
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE listing_id TEXT;
BEGIN
  SELECT "listingId" INTO listing_id FROM public.auctions WHERE id=p_auction;
  INSERT INTO public.simpledms_observation_states ("auctionId","runStart","runListingId")
    SELECT id,"startTime","listingId" FROM public.auctions WHERE id=p_auction
    ON CONFLICT ("auctionId") DO NOTHING;
  PERFORM public.simpledms_refresh_bid_state(listing_id,NULL);
  RETURN QUERY SELECT * FROM public.simpledms_observation_states WHERE "auctionId"=p_auction;
END $$;
REVOKE ALL ON FUNCTION public.simpledms_track_live_run(TEXT) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.simpledms_bid_state_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    PERFORM public.simpledms_refresh_bid_state(OLD."listingId",clock_timestamp() AT TIME ZONE 'UTC');
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD."listingId" IS DISTINCT FROM NEW."listingId" THEN
    PERFORM public.simpledms_refresh_bid_state(OLD."listingId",clock_timestamp() AT TIME ZONE 'UTC');
  END IF;
  PERFORM public.simpledms_refresh_bid_state(NEW."listingId",clock_timestamp() AT TIME ZONE 'UTC');
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.simpledms_bid_state_trigger() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER simpledms_bid_state AFTER INSERT OR DELETE OR UPDATE OF
  amount,"listingId","createdAt","deletedAt","cancelledAt","archivedAt"
  ON public.bids FOR EACH ROW EXECUTE FUNCTION public.simpledms_bid_state_trigger();

CREATE FUNCTION public.simpledms_run_state_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.simpledms_refresh_bid_state(NEW."listingId",NULL);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.simpledms_run_state_trigger() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER simpledms_run_state AFTER UPDATE OF "startTime","endTime","listingId"
  ON public.auctions FOR EACH ROW EXECUTE FUNCTION public.simpledms_run_state_trigger();
