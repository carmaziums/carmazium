-- Derived Postcodes.io GB discovery cache only: not KYC, an operating depot or road data.
CREATE TABLE marketplace_discovery_locations (
    "businessId" TEXT PRIMARY KEY REFERENCES dealer_profiles(id) ON DELETE CASCADE ON UPDATE CASCADE,
    "sourceHash" TEXT NOT NULL CHECK ("sourceHash" ~ '^[a-f0-9]{32}$'),
    postcode TEXT, latitude DOUBLE PRECISION, longitude DOUBLE PRECISION,
    region TEXT, county TEXT, district TEXT, country TEXT,
    "fetchedAt" TIMESTAMP(3) NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
    CHECK ("expiresAt" > "fetchedAt" AND "expiresAt" <= "fetchedAt" + INTERVAL '15 minutes'),
    CHECK ((postcode IS NULL AND latitude IS NULL AND longitude IS NULL AND country IS NULL
            AND region IS NULL AND county IS NULL AND district IS NULL) OR
        (postcode IS NOT NULL AND postcode !~ '^BT' AND latitude IS NOT NULL AND longitude IS NOT NULL
            AND latitude BETWEEN 49 AND 61 AND longitude BETWEEN -9 AND 2.5
            AND country IS NOT NULL AND country IN ('England', 'Scotland', 'Wales'))),
    CHECK (length(postcode) <= 8 AND length(region) <= 120 AND length(county) <= 120 AND length(district) <= 120)
);
-- statement-break
CREATE INDEX marketplace_discovery_locations_lat_lon_idx ON marketplace_discovery_locations (latitude, longitude);
-- statement-break
CREATE INDEX marketplace_discovery_locations_region_idx ON marketplace_discovery_locations (lower(region));
-- statement-break
CREATE INDEX marketplace_discovery_locations_county_idx ON marketplace_discovery_locations (lower(county));
-- statement-break
CREATE INDEX marketplace_discovery_locations_district_idx ON marketplace_discovery_locations (lower(district));
-- statement-break
ALTER TABLE marketplace_discovery_locations ENABLE ROW LEVEL SECURITY;
-- statement-break
REVOKE ALL ON marketplace_discovery_locations FROM PUBLIC;
-- statement-break
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON marketplace_discovery_locations FROM anon; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON marketplace_discovery_locations FROM authenticated; END IF;
END $$;
