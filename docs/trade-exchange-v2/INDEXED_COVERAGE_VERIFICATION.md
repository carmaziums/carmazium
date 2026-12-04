# Indexed postcode coverage candidate search

Continues #1046/#1049 in existing draft #1061 from `f280bca6f1cc1309ba4f8c7986bf82e209ff4ffb`. No production migration, deployment, payment activation or store release.

## Problem and resulting behaviour

Previously the catalogue fetched at most 501 published provider offerings before applying collection/destination coverage and vehicle matching in application code. More than 500 unrelated offerings could therefore reject a narrow local search even when only a few providers matched.

The database now filters collection coverage, destination coverage, supported vehicles and the relevant business service switch before that safety limit. Both catalogue listing and read-only price comparison reuse the same candidate query. Final configuration/eligibility validation and filtering remain in place before pagination. More than 500 matching candidates still require a narrower search; this change does not silently truncate comparison results.

Postcode membership uses exact JSON containment, so B does not match BA or BR. Nationwide and explicit postcode-area coverage are supported; inspection ignores the irrelevant destination filter. Radius coverage remains publication-blocked until an authoritative operating base is available. Public cards still expose only an outward postcode, not a street address.

All search values remain bound SQL parameters. No input becomes SQL text or an identifier. The existing account, business, KYC, single rating, publication and immutable quotation rules are retained.

## Index and migration

An additive GIN `jsonb_path_ops` index on the existing offering configuration supports the collection/destination/vehicle containment predicates. The Prisma schema declares the same index. No new profile, coordinate store, public grant or RLS policy is introduced.

The migration was replayed only on `carmazium_damage_qa`. Existing stage/native evidence databases and production were not accessed by this work. The index can be removed independently if required; existing rows and append-only history do not depend on it. Production application remains separately gated.

This is a postcode-coverage candidate index. It does not implement latitude/longitude spatial indexes, radius/nearest discovery, county/region matching or Google data retention.

## Verification

- 90 catalogue/comparison/coverage regression tests passed.
- Three new real PostgreSQL acceptance cases passed.
- A rolled-back fixture contained 532 distinct synthetic providers: 501 unrelated providers, 25 local providers, a nationwide provider and destination/vehicle/area/paused/inspection edge cases. The filtered transport search returned all 26 matching offers over two pages, with no duplicates or omissions.
- Comparison ordered all 26 matching prices globally before pagination, used a synthetic route and wrote no quotation.
- Separate endpoint checks covered exact B/BA/GIR membership, nationwide, empty/null coverage and unsupported radius coverage.
- A rolled-back 6,000-revision fixture demonstrated the GIN index in PostgreSQL EXPLAIN ANALYZE without disabling sequential scans or forcing planner settings. The test first flushed the bulk-load GIN pending list and analysed the table. This proves index usability for a selective predicate, not a production latency benchmark.
- RLS remained enabled with no public policies/grants; the append-only trigger still rejected modification. The synthetic scale fixtures were rolled back.
- Prisma schema validation, backend TypeScript and 118 reviewed knowledge fingerprints passed. The only knowledge-source change is the additive schema index; customer-facing facts are unchanged.
- Full local PostgreSQL regression: **89 passed / 11 external skipped**. Exact-head CI results are recorded on PR #1061 after push. Counts overlap and must not be added.

The first focused run exposed two fixture/setup problems: fixed-price test configurations retained mileage legs, and the bulk-loaded GIN pending list had not been flushed. Both were corrected before the successful run. The broader regression also exposed reusable dummy payment identifiers colliding with retained QA records; those fixtures now use unique malformed identifiers. The corrected full regression passed without deleting history.

## Acceptance boundary

Verified weighted component acceptance remains **52.12%**, with **47.88% remaining**. No additional compound gate is credited for this partial geography improvement. #1049 remains 3/6: full radius/region filters and geographic indexing, retention/cost terms, and actual application geography journeys remain open.

No real Google/Stripe requests, customer accounts, money movements or production data changes occurred in these tests. These are backend/database acceptance cases, not a new browser/native or physical-device journey.

Primary reference: https://www.postgresql.org/docs/17/datatype-json.html#JSON-INDEXING

[Sanitised acceptance evidence](evidence/indexed-coverage.json).
