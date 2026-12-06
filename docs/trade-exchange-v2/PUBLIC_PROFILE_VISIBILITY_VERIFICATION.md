# Public-profile visibility verification — 5 December 2026

## Change and scope

Trade Exchange discovery, comparison, publication readiness and new admissions now require the provider user's existing `showPublicProfile` preference to be exactly `true`. SQL filters hidden profiles before the 501-candidate cap; the shared eligibility check independently enforces the same condition. Missing or malformed projected visibility fails closed.

Existing row locks also cover visibility changes. Quotes recheck eligibility after routing, and availability, new holds and hold-to-booking conversion use the current locked provider state. Owner draft access and PAUSE remain available. The readiness message explains how to enable the existing profile preference.

An already-created booking can still be read, retried idempotently, confirmed and sent through the existing checkout path after profile hiding. Only the new visibility requirement is exempted there. Existing verification, deletion and other eligibility safeguards remain in force. No accepted price or quotation snapshot is changed.

Robots, profile indexing, public address fields, privacy defaults, publication history and production flags were not changed. No API3110 or Metro process was refreshed.

## Verification

| Check | Result and evidence |
| --- | --- |
| Focused backend regressions | 8 suites passed; 253 tests passed. 11 existing external PostgreSQL cases were skipped in this flag-off run. Includes 11 new visibility unit cases. |
| New PostgreSQL visibility suite | 12/12 passed on local PostgreSQL 17, process 2724, exit 0. |
| Backend TypeScript | `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`, process 42340, exit 0. |
| Owned diff whitespace | `git diff --check` clean. |
| Isolation cleanup | Exact owned target `carmazium_damage_qa_profile_visibility_20261205` dropped; source `carmazium_damage_qa` remained at 5,443 users and 1,805 jobs before/after. |

The PostgreSQL suite checks hidden, deleted and email-unverified providers; private owner drafts/readiness/PAUSE; 501 hidden candidates ahead of 22 visible candidates; hiding during a route; new availability/hold/conversion refusal; a hide between identity capture and locks; a concurrent hide blocked by the admission transaction; and existing-booking confirmation/checkout continuity with unchanged agreement and snapshot. It also proves that later capability re-verification still blocks the existing-booking resolver.

All records are synthetic. Routing and Stripe calls are mocked. These results prove PostgreSQL transaction/application behavior, not live routing, payments, physical-device accessibility, a release-candidate crawl or production activation. The source database was read only for counts and a schema-only dump; the committed additive operating-base migration was replayed solely in the owned clone.

## Reproduction

From `backend`, run the focused flag-off checks:

```powershell
node node_modules/jest/bin/jest.js --runInBand src/services/marketplace-profile-visibility.spec.ts src/services/marketplace-catalogue.spec.ts src/services/marketplace-base-pricing.spec.ts src/services/marketplace-base-radius.spec.ts src/services/marketplace-comparison.spec.ts src/services/marketplace-discovery.spec.ts src/services/marketplace-vehicle-conditions.spec.ts src/services/marketplace-catalogue-locking.integration.spec.ts
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
```

The new integration suite is `src/services/marketplace-profile-visibility.integration.spec.ts`. Run it only with `TRADE_POSTGRES_TEST=1` against its exact disposable loopback target, or the existing disposable CI target when `CI=true`. It refuses other hosts, ports and database names. Prepare the schema in a newly owned database, never in the normal development source, and drop that owned target after all connections close. The temporary local runner read the authorized synthetic loopback configuration without printing credentials, stripped inherited `PG*` variables, refused a pre-existing target, and cleaned up in `finally`; it was removed after verification. Root owns CI registration.
