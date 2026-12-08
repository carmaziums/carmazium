-- One existing account reputation, including legacy service-job reviews.
-- Apply after the 20260919 service-review baseline. No accounts or reviews are deleted.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
LOCK TABLE public.service_reviews, public.seller_reviews, public.seller_profiles, public.contractor_profiles IN SHARE ROW EXCLUSIVE MODE;

-- A null-listing profile review may already describe the same service. Never guess
-- at historical deduplication: resolve provenance before running this migration.
DO $$
BEGIN
 IF EXISTS (
  SELECT 1 FROM public.service_reviews sr
  JOIN public.contractor_profiles cp ON cp.id = sr."contractorId"
  JOIN public.seller_profiles sp ON sp."userId" = cp."userId"
  JOIN public.seller_reviews r ON r."sellerId" = sp.id AND r."reviewerId" = sr."customerId"
  WHERE r."listingId" IS NULL AND r.id NOT LIKE 'service-review:%'
 ) THEN RAISE EXCEPTION 'Review provenance must be reconciled before account reputation migration'; END IF;
 IF EXISTS (
  SELECT 1 FROM public.service_reviews sr JOIN public.contractor_profiles cp ON cp.id = sr."contractorId"
  WHERE cp."userId" = sr."customerId"
 ) THEN RAISE EXCEPTION 'Historical self-review requires explicit reconciliation'; END IF;
 IF EXISTS (
  SELECT 1 FROM public.service_reviews sr
  JOIN public.contractor_profiles cp ON cp.id = sr."contractorId"
  JOIN public.seller_reviews r ON r.id = 'service-review:' || sr.id
  JOIN public.seller_profiles sp ON sp.id = r."sellerId"
  WHERE sp."userId" <> cp."userId" OR r."reviewerId" <> sr."customerId" OR r."listingId" IS NOT NULL
 ) THEN RAISE EXCEPTION 'Canonical service review identity conflict'; END IF;
END $$;

DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.seller_reviews'::regclass AND conname = 'account_review_rating_range') THEN
  ALTER TABLE public.seller_reviews ADD CONSTRAINT account_review_rating_range CHECK (rating BETWEEN 1 AND 5) NOT VALID;
 END IF;
END $$;
ALTER TABLE public.seller_reviews VALIDATE CONSTRAINT account_review_rating_range;
CREATE UNIQUE INDEX IF NOT EXISTS account_review_generic_pair
 ON public.seller_reviews ("sellerId", "reviewerId") WHERE "listingId" IS NULL AND id NOT LIKE 'service-review:%';

-- Protect the legacy API field from old application versions writing the former
-- weighted score. It is now only a compatibility name for the shared average.
CREATE OR REPLACE FUNCTION public.account_review_guard_profile_cache()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
 SELECT COALESCE(round(avg(r.rating)::numeric, 1)::double precision, 0)
 INTO NEW."reliabilityScore" FROM public.seller_reviews r WHERE r."sellerId" = NEW.id;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS account_review_guard_profile_cache ON public.seller_profiles;
CREATE TRIGGER account_review_guard_profile_cache BEFORE INSERT OR UPDATE OF "reliabilityScore" ON public.seller_profiles
FOR EACH ROW EXECUTE FUNCTION public.account_review_guard_profile_cache();

-- Client applications use the authenticated backend review endpoints. The old
-- ALL policy with WITH CHECK true allowed direct inserts without eligibility.
REVOKE INSERT, UPDATE, DELETE ON public.seller_reviews FROM anon, authenticated;
DROP POLICY IF EXISTS reviews_author_write ON public.seller_reviews;

CREATE OR REPLACE FUNCTION public.account_review_lock_subject()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND (OLD."sellerId" <> NEW."sellerId" OR OLD."reviewerId" <> NEW."reviewerId" OR OLD.id <> NEW.id) THEN
  RAISE EXCEPTION 'Review identity is immutable';
 END IF;
 -- Serialise writes before the aggregate refresh, including concurrent reviewers.
 PERFORM id FROM public.seller_profiles WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD."sellerId" ELSE NEW."sellerId" END FOR UPDATE;
 IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.account_review_refresh_cache()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE profile_id text;
BEGIN
 profile_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."sellerId" ELSE NEW."sellerId" END;
 UPDATE public.seller_profiles SET "reliabilityScore" = 0 WHERE id = profile_id;
 UPDATE public.contractor_profiles cp
 SET rating = COALESCE((SELECT round(avg(r.rating)::numeric, 1)::double precision FROM public.seller_reviews r WHERE r."sellerId" = profile_id), 0),
     "totalReviews" = (SELECT count(*)::integer FROM public.seller_reviews r WHERE r."sellerId" = profile_id),
     "updatedAt" = now()
 WHERE cp."userId" = (SELECT "userId" FROM public.seller_profiles WHERE id = profile_id);
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS account_review_lock_subject ON public.seller_reviews;
CREATE TRIGGER account_review_lock_subject BEFORE INSERT OR UPDATE OR DELETE ON public.seller_reviews
FOR EACH ROW EXECUTE FUNCTION public.account_review_lock_subject();
DROP TRIGGER IF EXISTS account_review_refresh_cache ON public.seller_reviews;
CREATE TRIGGER account_review_refresh_cache AFTER INSERT OR UPDATE OR DELETE ON public.seller_reviews
FOR EACH ROW EXECUTE FUNCTION public.account_review_refresh_cache();

CREATE OR REPLACE FUNCTION public.tradexchange_sync_account_review()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE profile_id text; owner_id text;
BEGIN
 IF TG_OP = 'DELETE' THEN
  -- Retain historical feedback; any moderation must explicitly address the
  -- canonical record rather than silently deleting it with a compatibility row.
  RAISE EXCEPTION 'Service review history cannot be deleted through the legacy store';
 END IF;
 IF TG_OP = 'UPDATE' AND (OLD.id <> NEW.id OR OLD."jobId" <> NEW."jobId" OR OLD."customerId" <> NEW."customerId" OR OLD."contractorId" <> NEW."contractorId") THEN
  RAISE EXCEPTION 'Service review identity is immutable';
 END IF;
 SELECT "userId" INTO STRICT owner_id FROM public.contractor_profiles WHERE id = NEW."contractorId";
 IF owner_id = NEW."customerId" THEN RAISE EXCEPTION 'You cannot review your own account'; END IF;
 INSERT INTO public.seller_profiles (id, "userId", "reliabilityScore", "totalSales", "totalListings", "responseRate", "createdAt", "updatedAt")
 VALUES (gen_random_uuid()::text, owner_id, 0, 0, 0, 0, now(), now())
 ON CONFLICT ("userId") DO UPDATE SET "userId" = EXCLUDED."userId"
 RETURNING id INTO profile_id;
 INSERT INTO public.seller_reviews (id, "sellerId", "reviewerId", "listingId", rating, comment, "createdAt", "updatedAt")
 VALUES ('service-review:' || NEW.id, profile_id, NEW."customerId", NULL, NEW.rating, NEW.comment, NEW."createdAt", NEW."updatedAt")
 ON CONFLICT (id) DO UPDATE SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, "updatedAt" = EXCLUDED."updatedAt";
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS service_reviews_refresh_rating ON public.service_reviews;
CREATE TRIGGER service_reviews_refresh_rating AFTER INSERT OR UPDATE OR DELETE ON public.service_reviews
FOR EACH ROW EXECUTE FUNCTION public.tradexchange_sync_account_review();

INSERT INTO public.seller_profiles (id, "userId", "reliabilityScore", "totalSales", "totalListings", "responseRate", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, cp."userId", 0, 0, 0, 0, now(), now()
FROM public.contractor_profiles cp WHERE EXISTS (SELECT 1 FROM public.service_reviews sr WHERE sr."contractorId" = cp.id)
ON CONFLICT ("userId") DO NOTHING;
INSERT INTO public.seller_reviews (id, "sellerId", "reviewerId", "listingId", rating, comment, "createdAt", "updatedAt")
SELECT 'service-review:' || sr.id, sp.id, sr."customerId", NULL, sr.rating, sr.comment, sr."createdAt", sr."updatedAt"
FROM public.service_reviews sr JOIN public.contractor_profiles cp ON cp.id = sr."contractorId"
JOIN public.seller_profiles sp ON sp."userId" = cp."userId"
ON CONFLICT (id) DO NOTHING;
UPDATE public.seller_profiles SET "reliabilityScore" = 0;
UPDATE public.contractor_profiles cp SET
 rating = COALESCE((SELECT round(avg(r.rating)::numeric, 1)::double precision FROM public.seller_reviews r JOIN public.seller_profiles sp ON sp.id = r."sellerId" WHERE sp."userId" = cp."userId"), 0),
 "totalReviews" = (SELECT count(*)::integer FROM public.seller_reviews r JOIN public.seller_profiles sp ON sp.id = r."sellerId" WHERE sp."userId" = cp."userId"),
 "updatedAt" = now();
-- Also initialise an added service capability's compatibility cache from the
-- account's existing reviews (no rating reset when becoming a provider).
CREATE OR REPLACE FUNCTION public.account_review_initialise_provider()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
 IF TG_OP = 'INSERT' THEN
  PERFORM id FROM public.seller_profiles WHERE "userId" = NEW."userId" FOR UPDATE;
 END IF;
 SELECT COALESCE(round(avg(r.rating)::numeric, 1)::double precision, 0), count(*)::integer
 INTO NEW.rating, NEW."totalReviews"
 FROM public.seller_reviews r JOIN public.seller_profiles sp ON sp.id = r."sellerId" WHERE sp."userId" = NEW."userId";
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS account_review_initialise_provider ON public.contractor_profiles;
CREATE TRIGGER account_review_initialise_provider BEFORE INSERT OR UPDATE OF rating, "totalReviews" ON public.contractor_profiles
FOR EACH ROW EXECUTE FUNCTION public.account_review_initialise_provider();
REVOKE ALL ON FUNCTION public.account_review_lock_subject(), public.account_review_refresh_cache(),
 public.tradexchange_sync_account_review(), public.account_review_initialise_provider(), public.account_review_guard_profile_cache() FROM PUBLIC, anon, authenticated;
COMMIT;
