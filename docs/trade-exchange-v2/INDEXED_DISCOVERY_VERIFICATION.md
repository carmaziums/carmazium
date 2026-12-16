# Indexed provider discovery verification

Date: 4 December 2026 (Europe/London). Continues draft #1061 from `a45fb6b92622ee9a55c9060b150205ec11c31ed0`.

## Result

The optional indexed path applies geographical restrictions in PostgreSQL **before** the 501-row sentinel limit. A search with 501 unrelated remote providers can therefore return its complete local results. More than 500 actual matching candidates still fails with the existing narrowing message; no partial first-500 result is returned. Nearest ordering and eligibility run before pagination; comparison remains globally price ordered.

The new private `marketplace_discovery_locations` table is a replaceable cache keyed by the existing shared business ID. It is not another business profile, KYC record, rating, or verified operating depot. It stores postcode centroids and administrative labels from the existing Postcodes.io adapter; no Google content is used.

Numeric latitude/longitude B-tree indexing uses retail `geoBounds`, followed by the exact same 3958.8-mile haversine calculation in SQL. Case-insensitive region, county and council matching have expression indexes. No PostGIS extension or new paid service is required. The existing GIN postcode-coverage index remains in use.

## Safety and refresh

- The cache is private: RLS enabled, no public policies or grants to PUBLIC/anon/authenticated.
- One current row per shared business, with a source-address change detector. This MD5 value is only a change detector, never an authentication credential.
- Positive entries last 15 minutes; known unavailable/ambiguous/unsupported entries last two minutes. No NI BT postcode is sent to the new adapter.
- If any otherwise matching published candidate lacks a fresh source-matching record, the entire geography query fails closed, including when the stale candidate was previously outside the radius.
- Readiness and matching share one SQL statement/snapshot. Refresh finishes external work before writes and atomically rechecks the profile address, preventing a concurrent edit from receiving an apparently current old location.
- Latitude/longitude, full postcode, source hash and private street address remain absent from provider cards.
- Refresh uses keyset batches of at most 100 with an explicit batch budget and resumable cursor. No scheduler, startup hook, HTTP write endpoint, or request-triggered provider refresh was added.
- A timestamp(3) rounding issue discovered in PostgreSQL acceptance was corrected: freshness compares at the stored precision.
- Existing BASE_RADIUS booking eligibility, KYC, road distance, immutable prices, payment controls and production operation remain unchanged.

## Verification

| Check | Result |
| --- | --- |
| Focused discovery/catalogue/comparison/coverage tests | 139 passed, including ten new index/refresh boundary cases |
| Actual disposable PostgreSQL, final network-enabled run | 92 passed / 11 unrelated external cases skipped |
| Actual public postcode → private cache → catalogue | B19 1ES resolved through Postcodes.io; West Midlands/Birmingham and zero-distance catalogue result verified; isolated transaction rolled back |
| Catalogue scale fixture | 532 synthetic providers; 501 remote candidates no longer block local filtering; 28 local delivery results over 20/8 pages; combined service/postcode/vehicle comparison returns 25 with globally lowest price first |
| Location-index scale fixture | 6,000 synthetic shared profiles/locations; unforced EXPLAIN ANALYZE selects latitude/longitude and region indexes; exact distance rejects a point inside the bounding box but outside the circle |
| Cache correctness | Missing/expired/changed-address fail closed; concurrent source edit writes zero rows; fresh NI negative record contains no coordinates; bounded cursor progression and positive/negative expiry verified |
| Privacy | RLS/no policies/public grants verified; results omit private location fields; database errors are replaced by generic safe messages |
| Static checks | Backend TypeScript, Prisma schema validation and 118 reviewed knowledge fingerprints passed |

These counts overlap and are not added. The external lookup is real, while profiles, KYC, providers, prices and comparison routes in these tests are synthetic. Only `carmazium_damage_qa` was used. All scale and network fixtures roll back. No production/stage/native-evidence database was changed.

Full local backend regression passed: **2,928 tests / 251 skipped**, 218 passing suites. Exact-head CI is recorded on the existing PR/tracker after completion. Backend CI now includes this derived table in its backup/restore row/checksum/RLS check alongside the nine historical marketplace tables. No new UI was introduced; the earlier web/native light/dark evidence remains applicable to the unchanged controls, not a fresh authenticated UI claim.

## Operation and release boundary

Both `TRADEXCHANGE_DISCOVERY_INDEX_ENABLED` and `TRADEXCHANGE_DISCOVERY_INDEX_REFRESH_ENABLED` default off. Deployment of the additive migration and an approved refresh operation are prerequisites for future activation; neither occurred in production.

Explicit development/approved maintenance command from backend (after migration, with authorised database configuration in process environment):

```sh
TRADEXCHANGE_DISCOVERY_INDEX_REFRESH_ENABLED=true npx ts-node src/services/refresh-marketplace-discovery-index.ts --write --max-batches=10
```

An incomplete run emits only counts and a resumable business-ID cursor; pass `--after=cursor` to continue. Errors do not print connection strings, addresses or provider HTTP details. Operators must complete and monitor refresh within TTL before enabling indexed discovery; incomplete/expired data produces an unavailable response. Pending operational activation is not represented as a production-ready service.

## Acceptance

The existing **geo indexes** criterion in #1049 now has implementation, real PostgreSQL query-plan/scale/privacy evidence and an actual public-source ingestion check. #1049 becomes **4/6**. This adds 10/6 weighted points, using the register's unrounded fractions: **53.79% verified component acceptance; 46.21% remaining**.

The compound radius/postcode/region criterion remains open for full geographical scope/verified operating-base coverage. NI commercial-data licensing, routing retention/cost approval, complete application real-address continuity and the other commercial/native/release gates remain open. #1052 remains 4/7; #1053 remains uncredited. No production deployment/migration, live payment activation or store release.

## Sources reviewed

- PostgreSQL 17: [multicolumn indexes](https://www.postgresql.org/docs/17/indexes-multicolumn.html), [index types](https://www.postgresql.org/docs/17/indexes-types.html).
- Postcodes.io [licences](https://postcodes.io/docs/licences/): GB source terms and NI commercial restriction. Existing four attribution statements are preserved in both clients.
- [Earlier retail reuse and UI evidence](RETAIL_GEOGRAPHY_DISCOVERY_VERIFICATION.md).
