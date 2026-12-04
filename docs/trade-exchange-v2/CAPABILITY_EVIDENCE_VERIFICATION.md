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
