# Staff purchase permission status verification

Verified locally on 5 December 2026. This changes status reporting, not owner grants or purchase execution rules.

## Contract

The owner team and permission-save responses now report `delegationActive` from the same exact `TRADEXCHANGE_STAFF_PURCHASES_ENABLED === 'true'` predicate used by runtime staff delegation. The owner endpoints retain their marketplace gate and ownership checks. The flag remains default off; no environment values were changed.

This boolean describes permission delegation. Capacity holds, direct booking and sandbox checkout retain their separate availability checks. Enabled delegation still requires active membership, a current explicit owner booking grant, and a separate payment grant. Roles do not grant purchase permissions.

Web and native validate the response as a strict boolean, then show the verified status. Enabled copy explains that staff must use this business account and that booking/payment availability is checked separately. Loading and failed reads make no active/inactive claim. A save acknowledgement cannot overwrite the fresh team response. Existing workspace, revision, duplicate-save and stale-response protections remain unchanged.

## Verification

- Backend: 28/28 tests passed across `service-customer-permissions.service.spec.ts` (13 new cases) and `marketplace-purchase-staff-boundary.spec.ts` (15 existing cases).
- Web/native rendered contract and interaction suite: 30/30 passed, including 11 new cases and byte-identical hook parity.
- Backend, native and web TypeScript checks exited 0.
- Scoped `git diff --check` passed.

Coverage includes exact flag parsing (including boolean true and malformed strings failing closed), flag changes between requests, explicit separate grants/revocation, stale membership/revisions, personal workspace isolation, disabled marketplace, malformed DTOs, loading/error status, save/reload precedence and source-purchase privacy.

The existing PostgreSQL integration assertion was updated because its config stub returns string true for every flag; it correctly expects enabled delegation with both staff grants still false. That database suite was not rerun for this status-only slice. No database/schema/membership SQL changed. The new backend unit suite and existing frontend suite are included by current CI commands.

## Limits

No ADB interaction, Metro/API reload, normal-app runtime acceptance, external calls, deployment, release, flag activation or acceptance percentage change occurred in this slice. The running normal-app session retains its previous bundle until a later coordinated reload. Earlier verification documents describe their historical checkpoints; this document supersedes their hardcoded-false status description for the current source.
