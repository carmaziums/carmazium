CREATE TABLE "terms_acceptances" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
 "version" TEXT NOT NULL,
 "documentSha256" TEXT NOT NULL,
 "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "channel" TEXT NOT NULL,
 CONSTRAINT "terms_acceptances_userId_version_key" UNIQUE ("userId", "version")
);
ALTER TABLE "terms_acceptances" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "terms_acceptances" FROM PUBLIC, anon, authenticated;

CREATE TABLE "terms_notice_deliveries" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
 "version" TEXT NOT NULL,
 "documentSha256" TEXT NOT NULL,
 "notifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "terms_notice_deliveries_userId_version_key" UNIQUE ("userId", "version")
);
ALTER TABLE "terms_notice_deliveries" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "terms_notice_deliveries" FROM PUBLIC, anon, authenticated;
