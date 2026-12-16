# Private operating-base and routing checkpoint — 5 December 2026

This checkpoint prepares shared-business location authority and normal-app testing. It does not enable radius coverage, publish providers, activate production bookings/payments, deploy, merge or release an app. Weighted component acceptance remains **60.21% verified / 39.79% remaining**.

## Result

- Owners can submit a first-party premises point against an existing shared business address and private KYC proof. Administrators explicitly review or withdraw the current version. Evidence, review and withdrawal history are immutable; source changes invalidate approval monotonically.
- An internal bounded resolver supplies current approved base references and transient points. Core KYC, capability, publication and payment eligibility remain separate. There is no public radius consumer in this checkpoint.
- Catalogue eligibility retains all five authority locks, locks the exact KYC binding, rejects concurrent edits with a controlled conflict, independently rechecks the canonical relationship and rereads eligibility before admission. It does not wait with a partial lock set.
- Routing has a request-local endpoint context. Coverage preparation and a subsequent customer route can share pending geocodes. Contexts are limited to 16 endpoints and explicitly disposed; public results contain no coordinates or place IDs. UK geometry bounds reject inconsistent overseas points even when response metadata claims a GB postcode. There is no persistent coordinate cache or new live routing approval.
- The preceding native owner-pricing commit adds one Service prices route in the existing provider workspace. Its scoped emulator evidence and limitations are in [NATIVE_OWNER_PRICING_VERIFICATION.md](NATIVE_OWNER_PRICING_VERIFICATION.md).
- Guarded normal-app QA scripts require the exact fresh local database, two verified allowed identities and explicit opt-ins. Real account identities are projected into synthetic local roles/businesses. Payments, outbound email/notification delivery, private storage writes and push registration are blocked. Ordinary UI journeys are tracked separately and are not claimed by host assembly tests.

## Verification

These scopes overlap and must not be added into a purported unique total:

| Scope | Verified result |
|---|---|
| Private base authority, withdrawal and resolver | 50 unit and 34 real PostgreSQL tests; two strengthened cases rerun |
| Catalogue locking and eligibility | 93 passed, exit 0: 11 new PostgreSQL, 7 new unit and 75 existing cases |
| Routing/context regression before final UK bounds | 205 passed; separate routing budget suite 47 passed, 10 opt-in cases skipped |
| Final UK bounds with road/current-routes/comparison suites | 135 passed, exit 0, including five new inconsistent-geometry cases |
| Normal-app host, identity and fixture boundaries | 44 offline backend guard tests after a fresh backend build |
| Native baseline pricing | 19 focused and 16 existing provider/layout tests; native TypeScript and generated parity |
| Local QA push/release separation | 11 push boundary and 10 release guard tests |

Backend/native typechecks, focused whitespace checks and reviewed knowledge fingerprints passed in their stated local scopes. An independent read-only review found no new blocking defect in the private base or catalogue lock changes. The routing tests use synthetic provider responses; they do not establish real geography or contractual retention rights.

Both base migrations were installed after Prisma db push in a fresh disposable database. Named foreign-key/unique bindings, 17 checks and five guards were verified. Reinstall retained 38 submissions, 29 reviews and four withdrawals. The owned base and locking databases were removed after testing. The original QA database and original installed app remain preserved.

CI now exercises the new base/locking suites and the post-build isolated-host guards, and includes three base-history tables in the existing backup/restore checksum and RLS checks. Current-head CI outcomes must be read from PR #1061; configuring a check is not evidence that its next run passed.

## Deployment and remaining acceptance

Apply `20261205040000_business_operating_base_phase_one` and then `20261205050000_business_operating_base_withdrawal` before starting this expanded backend. The new Prisma profile scalar affects ordinary reads even while radius features are disabled. Prisma db push alone does not install the guards. This is a rehearsal requirement, not production deployment authorisation.

The complete private API and trust limits are in [OPERATING_BASE_PHASE_ONE_VERIFICATION.md](OPERATING_BASE_PHASE_ONE_VERIFICATION.md). Radius candidate filtering, property-level pickup/destination checks, private quotation stamps, admission revalidation, UI disclosure and their combined acceptance remain subsequent work. Normal-app owner/staff journeys, the remaining pricing/payment matrix, actual commercial fees/VAT, data-use rights and coordinated release/cutover remain open.
