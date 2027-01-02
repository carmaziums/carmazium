-- Additive only: historical listings/drafts retain NULL (legacy) and their evidence.
-- No v2 database default: only an explicit server-approved fresh creation can opt in.
ALTER TYPE "body_type" ADD VALUE IF NOT EXISTS 'MOTORHOME';

ALTER TABLE "listings"
    ADD COLUMN "damageSchemaVersion" INTEGER,
    ADD COLUMN "damageModelId" TEXT;
