# Capability application concurrency and suspension verification

Date: 4 December 2026 (Europe/London). Continues draft #1061 from `9679fd23950616aab04ff3f0ec95470c3f4abf00`.

## Problem and correction

The legacy contractor application path could turn a suspended capability back into PENDING. Both the contractor and shared-business paths read state and then performed an unconditional update during reapplication, allowing an older application request to overwrite a concurrent administrator's approval, suspension or revised rejection.

Both existing paths now share `applyExistingProfileCapability`:

- Only delivery/collection/recovery's existing DELIVERY capability and INSPECTION can be requested. Finance/warranty registration restrictions remain.
- The caller retains its existing owner/account/partner-agreement authorization. No new endpoint, role, profile, KYC or rating is created.
- First applications create one capability. A concurrent unique-key conflict reloads the winner without reporting another changed application.
- Existing pending records are idempotent; shared-business approved records are returned unchanged. The legacy already-approved conflict response is preserved.
- Suspended capabilities cannot be self-reactivated.
- Reapplication changes REJECTED to PENDING only when both state and the exact updatedAt version still match. A concurrent admin decision is reloaded and retained.
- Legitimate reapplication clears the service verification completion/expiry/reminders on both paths. An old VERIFIED service state becomes IN_REVIEW. Shared core KYC and uploaded evidence records are untouched.
- Existing application notices are emitted only when this request created or transitioned the capability. Tests replace notification/email delivery; no message was sent to a real user.

No database migration, extra identity model or feature activation is involved.

## Verification

| Layer | Result |
| --- | --- |
| Focused helper, legacy provider and shared-business suites | 93 passed; includes 15 new transition/race unit cases |
| Actual disposable PostgreSQL suite | 97 passed / 12 external cases skipped |
| New database acceptance | Six cases: simultaneous first requests, simultaneous reapplications, concurrent APPROVED/SUSPENDED/revised-REJECTED decisions, and suspended legacy service rejection |
| Shared identity preservation | One existing profile/account; account role unchanged; approved core KYC record identical after service reapplication |
| Static checks | Backend TypeScript and 118 reviewed knowledge fingerprints passed |

The first-application and reapplication database tests use barriers to ensure competing requests read the same starting state before their writes. Admin-race tests deliberately change the database between the application read and conditional write. These are actual PostgreSQL transactions/concurrency with synthetic local identities, not production-account, signed-in-browser, staff or physical-device acceptance.

Only `carmazium_damage_qa` was used. No Stripe, Google, Supabase login/storage or external payment traffic was needed. Full local backend regression passed **2,943 tests / 257 skipped**, 219 suites. Exact-head CI results are recorded in the existing PR/tracker. Totals overlap and are not added.

## Acceptance and release

This closes the identified suspension/race defects within the capability-activation work. The compound authorised add-capability acceptance still needs complete authenticated browser/native and role verification. No new compound criterion is credited: **53.79% verified component acceptance / 46.21% remaining**; #1051 remains 6/7, #1052 4/7, #1053 uncredited.

Production deployment, marketplace activation, payment activation and store release remain disabled for this work. Existing accounts, application identities, historical bookings, price snapshots and shared ratings are preserved.
