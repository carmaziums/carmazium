-- Additive, no backfill and no activation. Written Schedule D approval is separate.
CREATE TABLE "account_partner_notices" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
 "version" TEXT NOT NULL, "documentSha256" TEXT NOT NULL,
 "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "channel" TEXT NOT NULL CHECK ("channel" IN ('WEB','ANDROID','IOS')),
 "withdrawnAt" TIMESTAMP(3),
 UNIQUE ("userId", "version"), UNIQUE ("userId", "id")
);
ALTER TABLE "account_partner_notices" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "account_partner_notices" FROM PUBLIC, anon, authenticated;
ALTER TABLE "listings" ADD COLUMN "partnerAccountNoticeId" TEXT,
 ADD COLUMN "partnerPermissionDerivedAt" TIMESTAMP(3), ADD COLUMN "partnerPermissionDerivedBy" TEXT,
 ADD CONSTRAINT "listings_partner_account_seller_fkey" FOREIGN KEY ("sellerId", "partnerAccountNoticeId")
 REFERENCES "account_partner_notices"("userId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
-- Client roles must never set protected provenance, even with a table-wide grant.
CREATE FUNCTION protect_account_partner_provenance() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF current_user IN ('anon','authenticated') AND (TG_OP = 'UPDATE' OR NEW."partnerAccountNoticeId" IS NOT NULL OR NEW."partnerPermissionDerivedAt" IS NOT NULL OR NEW."partnerPermissionDerivedBy" IS NOT NULL) THEN
  RAISE EXCEPTION 'Partner provenance is server managed';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_account_partner_provenance BEFORE INSERT OR UPDATE OF
 "partnerAccountNoticeId", "partnerPermissionDerivedAt", "partnerPermissionDerivedBy"
 ON "listings" FOR EACH ROW
 EXECUTE FUNCTION protect_account_partner_provenance();
-- Preserve existing column grants; replace a broad SELECT grant only if one exists.
DO $$ DECLARE role_name TEXT; allowed_columns TEXT; BEGIN
 SELECT string_agg(quote_ident(column_name), ', ') INTO allowed_columns
 FROM information_schema.columns WHERE table_schema='public' AND table_name='listings'
 AND column_name NOT IN ('partnerDistributionAcceptedAt','partnerDisclosureVersion','partnerDisclosureSha256','partnerDisclosureChannel','partnerAccountNoticeId','partnerPermissionDerivedAt','partnerPermissionDerivedBy');
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF has_table_privilege(role_name, 'public.listings', 'SELECT') THEN
   EXECUTE format('REVOKE SELECT ON public.listings FROM %I',role_name);
   EXECUTE format('GRANT SELECT (%s) ON public.listings TO %I',allowed_columns,role_name);
  END IF;
  EXECUTE format('REVOKE SELECT ("partnerAccountNoticeId", "partnerPermissionDerivedAt", "partnerPermissionDerivedBy") ON public.listings FROM %I',role_name);
 END LOOP;
END $$;
