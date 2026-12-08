-- Personal account bookmarks only. Public/profile attributes are never copied here.
CREATE TABLE IF NOT EXISTS saved_marketplace_providers (
    "userId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "saved_marketplace_providers_pkey" PRIMARY KEY ("userId", "businessId"),
    CONSTRAINT "saved_marketplace_providers_userId_fkey" FOREIGN KEY ("userId") REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "saved_marketplace_providers_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES dealer_profiles(id) ON DELETE CASCADE ON UPDATE CASCADE
);
-- statement-break
CREATE INDEX IF NOT EXISTS "saved_marketplace_providers_businessId_idx" ON saved_marketplace_providers ("businessId");
-- statement-break
ALTER TABLE saved_marketplace_providers ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON saved_marketplace_providers FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON saved_marketplace_providers FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON saved_marketplace_providers FROM authenticated; END IF;
END $$;
