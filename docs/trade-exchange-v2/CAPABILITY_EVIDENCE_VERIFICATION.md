# Capability evidence approval verification — 4 December 2026

## Implemented
Future-dated insurance no longer satisfies capability readiness or receives early administrator approval. Invalid dates and expired evidence fail closed; valid-from is inclusive and expiry is exclusive. Missing legacy valid-from dates remain supported. Advance renewals can still be uploaded as pending without removing current approval.

Approval now compares the evidence metadata read by the service with the row being updated. A changed row produces HTTP 409 and rolls back supersession of existing cover. This protects changes between the service read and write; it is not a browser-held document-version acceptance test.

Migration `20261204113000_service_liability_evidence_types` permits the two Public Liability evidence types required by the application. It retains all eight legacy types, rejects unknown types, and does not rewrite documents, approvals, identities or history. The migration has not been applied to production. It does not retroactively recalculate stored verification flags.

## Verified locally
- The new date regressions first reproduced 10 failures against the preceding implementation.
- The stale-review PostgreSQL regressions first reproduced two failures before the update guard.
- Four focused suites: 124 passed, including advance-renewal upload preservation.
- Final backend regression: 2,956 passed, 269 skipped; 219 suites passed, 26 skipped. The focused results overlap this run and must not be added.
- Separate real PostgreSQL suite: 9 passed. Delivery and inspection cover early approval, current-cover preservation, valid renewal supersession, date-bound readiness and changed-metadata rejection.
- Migration replayed twice per rollback-only fixture; existing evidence row counts and checksums unchanged. Every legacy type remains accepted and unknown evidence rejected.
- Backend TypeScript and build passed; 118 knowledge fingerprints passed; git whitespace checks passed.

## Isolation and limits
The database cases used synthetic owner/admin, business, core KYC, capability and document metadata in disposable local `carmazium_damage_qa`. The actual service and SQL executed inside transactions/savepoints. Every test transaction rolled back; fixture users were absent afterwards, and the original database evidence-type constraint remained unchanged outside those transactions. Core KYC and the single provider extension were preserved.

These are service/database checks, not real administrator sign-in, authenticated document upload, inspection of an actual insurance certificate, or full browser/native activation acceptance. No Supabase, Stripe, Maps or live payment traffic was used. No production schema/configuration/account or store release changed.

## Acceptance
Weighted component acceptance remains **53.79%**, with **46.21% remaining**. #1051 remains **6/7**: complete new capability activation still needs its end-to-end acceptance. #1052 remains 4/7 and #1053 remains uncredited. This checkpoint fixes prerequisites and earns no partial compound-gate credit.

Machine-readable record: [capability evidence](evidence/capability-evidence-verification.json).


## Displayed-review version correction — 4 December 2026

A separate browser-held stale-review regression reproduced two failures: after an administrator corrected a pending certificate's expiry, approval from an older displayed copy restored the old expiry and approved it. The preceding service read/write guard did not cover changes made before the request started.

Capability evidence responses now include an opaque SHA-256 content revision, computed before the private storage path is removed and the preview URL is signed. Approval/rejection requires that displayed revision. Durable document metadata, file identity and review state participate; signed URL refreshes and profile-name changes do not. Atomic update conditions cover the same durable fields, preserving the earlier protection against changes during the request. Missing or stale revisions return 409 before approval. Existing administrator roles and access checks remain authoritative; the revision is a concurrency check, not an authentication credential.

The existing admin page sends the displayed revision and no longer sends its old expiry as an implicit correction. Four rendered tests exercise the actual page and API module: approve, reject, missing-version reload and stale-error/no-false-success. Public Liability types are also included in the web API union. Older review clients without a revision fail closed and must reload the updated page; web/backend release must be coordinated. No release occurred.

Final local validation: **2,974 backend tests passed / 271 skipped** (220 suites); **11 separate PostgreSQL cases passed**; **471 rendered regression tests passed**, including the four new page cases. The 64 focused backend results overlap the full run. Backend/web TypeScript, backend build and 118 knowledge fingerprints passed. PostgreSQL fixtures and migration rehearsals rolled back. No real sign-in, private upload, administrator account or full browser/native activation is claimed by this checkpoint.

The previous GitHub database job stalled during npm dependency installation. The disposable job now has a 20-minute limit, with an 8-minute dependency-install limit, so a stalled setup cannot occupy the PR validation queue indefinitely. Exact-head CI outcome belongs in PR #1061 and the parent tracker.

Acceptance remains **53.79% / 46.21% remaining**. Production accounts, documents, schema, configuration, booking/payment activation and store releases remain unchanged.


## Authenticated browser capability documents — 4 December 2026

Actual provider, administrator and unrelated-user sign-ins exercised the existing upload/review screens, real bearer-authenticated Nest controllers, private Supabase PNG/PDF storage and rollback-only PostgreSQL. Three documents were uploaded and reviewed; signed browser downloads matched exact bytes. The provider saw approved/current evidence after signing in again. Unrelated reads/admin reads/uploads returned 403; anonymous reads returned 401. Both capabilities remained PENDING with payout readiness incomplete. Shared provider identity/core KYC stayed unchanged.

Browser checks exposed and corrected light/dark status/action contrast and small evidence actions. Final 320 px/130%, 390 px and 1440 px checks passed both themes; minimum sampled contrast 5.29:1 and document actions at least 48 px. Six host rejection guards and eleven existing rendered interaction cases passed; web TypeScript and source CSS/bundle builds passed. The two runs removed their six owned objects, rolled back both transactions and locally signed out their twelve temporary sessions. No production account/profile/schema/configuration/payment or release change.

This closes the real browser upload/document-review subtask, not full capability activation, normal app navigation or native/physical-device acceptance. **53.79% verified / 46.21% remaining**; #1051 6/7, #1052 4/7, #1053 uncredited. [Evidence and exact limits](AUTHENTICATED_CAPABILITY_DOCUMENTS_BROWSER_VERIFICATION.md).


## Authenticated native capability documents — 4 December 2026

Actual Android picker uploads now cover delivery Motor Trade, delivery Public Liability and inspection Public Liability. Real administrator sign-in/review and signed exact-byte downloads were followed by approved/current native displays. Actual unrelated native access was denied; separate outsider read/admin/upload probes returned 403 and anonymous reads 401. The same shared profile and core KYC were preserved; both capabilities stayed PENDING because payout readiness remained incomplete.

Emulator checks corrected inputs below 48 dp, clipped date hints and faded disabled upload text. Final light and dark/130% forms passed visual inspection with measured controls. Three private test objects, three picker-cache copies and two owned Downloads files were removed; the local transaction rolled back and eight temporary login sessions signed out locally. Original app identity, font scale 1.0 and no owned reverse/Metro connections were verified. [Evidence and exact limits](AUTHENTICATED_CAPABILITY_DOCUMENTS_NATIVE_VERIFICATION.md).

This verifies the native document subtask, not complete activation, normal application navigation or physical devices. **53.79% verified / 46.21% remaining; #1051 6/7, #1052 4/7, #1053 uncredited.** No production configuration/deployment/migration, live activation or store release.


## 4 December continuation: stale final application decisions

A final capability approval previously read the application, waited for Stripe readiness, then updated by ID alone. During that wait a newer suspension, rejection or revised pending decision could be overwritten and an incorrect approval notification emitted.

The final write now matches the original capability status and `updatedAt` atomically. A lost match becomes HTTP 409 with a reload/review instruction; other database errors remain errors. Notifications run only after the guarded write succeeds. Existing payout/evidence/KYC requirements and API request shapes are preserved.

Six deterministic PostgreSQL interleavings reproduced the defect before the correction: DELIVERY and INSPECTION, each with newer SUSPENDED, REJECTED and same-status PENDING decisions. All six subsequently passed, preserving the complete newer row and suppressing notification/email calls. Two positive controls verified unchanged ready applications still become APPROVED/VERIFIED with the reviewed insurance expiry, one capability, one notification/email call and unchanged shared KYC. These use simulated Stripe responses and mocked notifications; no real email or payout was sent. They are not two-connection or live-Stripe concurrency tests.

Final capability-evidence database suite: **19 passed**, including the previous 11 evidence cases. The earlier affected service/database run passed 97 tests before adding the two positive controls; these counts overlap. All fixture identities, evidence and schema changes rolled back in the existing disposable local database. No retained production data was changed.

The reviewed knowledge-source fingerprint was refreshed; customer-facing service facts are unchanged. Broader regression and exact-head CI results are recorded in PR #1061.

This closes the reproduced in-flight final-review race. It does not certify full capability activation, normal application navigation, real payout readiness, all evidence-mutation concurrency or commercial release. **53.79% component acceptance / 46.21% remaining** is unchanged. No production deployment, migration, payment activation or store release.
