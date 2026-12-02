-- Additive only. Never infer/backfill legal disclosure evidence for old rows.
ALTER TABLE "listings" ADD COLUMN "partnerDisclosureVersion" TEXT,
  ADD COLUMN "partnerDisclosureSha256" TEXT,
  ADD COLUMN "partnerDisclosureChannel" TEXT;
