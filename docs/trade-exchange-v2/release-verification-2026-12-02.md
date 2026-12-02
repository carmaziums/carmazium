# Trade Exchange and dashboard release verification — 2 December 2026

## Ordered release and scope
The director approved the final designs and authorised merging pricing PR #1059 first. Pricing merged as 99d82a6491570bd8594fdb3a2d9178c74c12c08b. Its changes have been merged into this candidate without conflicts, preserving the approved pricing design and account activation behavior.

This is a feature-gated code release, not commercial activation of Trade Exchange 2.0. Production marketplace, provider-draft, road-routing and customizable dashboard flags remain unchanged/off. New service bookings and marketplace payments remain unavailable. Existing service obligations and vehicle auctions are preserved. No native store build is replaced or submitted.

## Technical checks
- Pre-integration candidate ff084e7b0539f6765335a8daf9b31bb4f7e23da1 passed Release Certification: https://github.com/carmaziums/carmazium/actions/runs/46948086759.
- The earlier failures were stale test harnesses: missing mocks for the gated dashboard import, missing explicit disabled rollout flags, and a notification assertion that expected the old non-atomic preferences merge. The tests now explicitly reject rendering the new component in legacy-mode tests. No production access control was weakened.
- All 268 native interaction/layout tests passed locally. This includes the existing iPhone/Android provider layout cases and the new dashboard suites. These are not physical-device acceptance.
- The integrated pricing regression suites passed 25 tests. Product-parity checks passed.
- Final combined-candidate CI and preview must pass before merge; see the PR conversation for the exact final run and head.

## Authenticated staging
Actual authorised account authentication, existing account IDs and shared business IDs were used against a real loopback Nest API and isolated PostgreSQL database. No Stripe, email or paid routing credentials were supplied.
- Existing dealer/provider functionality was checked as recorded with PR #1059.
- The dashboard was enabled only in isolated staging. GET /dashboard/business and saves to /dashboard/business/layout returned HTTP 200.
- Colour and optional larger-card choices survived a page reload. Reset saved successfully. Important payment and service-eligibility alerts stayed visible.
- Actual rendered widths 320, 360, 390, 430, 768, 1024 and 1440 had no horizontal overflow. Mobile used two cards per row; 768/1024 used three; 1440 used four within the existing sidebar.
- The real provider account requires service reverification. No approval, insurance, payout readiness or successful direct booking was fabricated.
- New provider marketplace and private offering endpoints returned 404 with their flags disabled.
- Hosted preview CORS prevented complete live-API dashboard checks; production CORS/security was not changed to bypass this. The isolated staging evidence is explicitly scoped.

## Additive migration and rollback
The exact additive migrations were rehearsed using PostgreSQL 17 with 17 integration tests across the offering and business-dashboard suites. A custom-format dump was restored into a separate isolated database. All 70 table row-count/content fingerprints matched; the three new marketplace tables were present.
Backup SHA-256: c63d9e633c27bc817c0a90335fcf3ef6352eb172b402eb3072a8ecdb2c48e00a.
See evidence/release-migration-restore.json.

This does not certify a production backup. No production migration was applied. Fly deployment has no automatic schema reconciliation/release command. Disabled marketplace routes reject before accessing new tables. Activation requires the controlled production backup/migration step and its verification.

Rollback: keep all new flags off and revert the code merge if required. Preserve additive tables, historical records, confirmed quotes and finances; do not DROP data as rollback.

## Remaining activation requirements
Complete eligible provider publication and real-routing/quotation/booking journeys, capacity/completion/refund/dispute safeguards, regulated test-payment and reconciliation acceptance, approved tax/fee/payout arrangements, controlled production migration, and supported native-device validation before the corresponding activation. Dashboard activation remains a separate controlled flag rollout; this record does not claim it is visible in production.

Additional expenditure incurred: £0.

## Evidence
- [Authenticated mobile dashboard](evidence/authenticated-dashboard-390.png)
- [Authenticated desktop dashboard](evidence/authenticated-dashboard-1440.png)
- [Seven-width and persistence results](evidence/authenticated-dashboard-checks.json)
- [Disabled route checks](evidence/release-disabled-endpoints.json)
- [Migration/restore evidence](evidence/release-migration-restore.json)

## Release hold discovered after the pricing merge
Pricing web deployment dpl_HbnH576VVodw6acWBqVwDFrGaMe8 is READY and aliased to both carmazium.com and www.carmazium.com. Its backend workflow https://github.com/carmaziums/carmazium/actions/runs/46949997234 passed tests, PostgreSQL authorization/payment safeguards and runtime image checks, but the explicit paid model-evaluation approval step failed and Fly deployment was skipped. Pricing changed no backend runtime source; the existing healthy backend remains in place.

PR #1057 changes backend/src/ai/mazium-platform-knowledge.ts. The existing change classifier returns required=true against pricing main, so the paid model gate applies to this candidate. The director forbids additional expenditure. No approval variable was changed, no paid evaluation was run, and no alternate deployment path was used to bypass the gate. PR #1057 must remain unmerged until this release requirement is legitimately satisfied.

This is an existing repository spending/release gate, not an additional design-approval request. All independent no-cost verification continues.

## Follow-up: atomic quotation and publication eligibility

A review found a check/save race after the road-routing response: a service could be paused or lose eligibility between the final eligibility read and quotation insertion. Publication could also read KYC while a concurrent KYC change was uncommitted.

The final check and snapshot insert now share a database transaction. Capability, account, shared business and provider rows remain locked through commit; the nullable KYC row is locked separately. Eligibility and publication are re-read after acquiring locks, so waiting on another transaction cannot retain its obsolete status. Routing completes before these locks are acquired. A quote that expires while waiting is rejected. Publication uses the same eligibility locking, retaining its exclusive capability lock and latest-revision check.

Local verification on the isolated PostgreSQL 17 database:
- 27 quotation unit tests passed.
- 17 provider/publication/quotation integration tests passed, including four new real row-lock contention cases: pause, insurance reverification, KYC change during quotation, and KYC change during publication.
- Backend TypeScript check passed.
- No schema change, production mutation, live route request, payment or expenditure was needed.

Release separation was reviewed but not applied. Removing the dashboard AI paragraph alone would not satisfy the existing conservative classifier for this candidate's shared backend changes. The paid evaluation gate and its spending authorisation remain unchanged. This correction does not establish booking, payment or commercial activation readiness.
