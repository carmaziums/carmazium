# Staff customer job lifecycle — 4 December 2026

Continues draft PR #1061 from `69da0b91e`. This is development behind the existing default-off staff execution flag. It does not activate production bookings, payments or owner grant controls.

## Implemented scope

- Job history and detail resolve the selected Personal/business customer through explicit owner grants. Reads recheck permission before returning private data. Provider visibility continues through its independent permission path.
- Completion codes, disputes, legacy cancellation/rescheduling and verified reviews retain the canonical business customer. Mutations recheck grants under the membership lock before job/payment work and write the actual staff actor/grant revision to the private append-only action ledger.
- Completion evidence reads recheck customer access after signing private URLs. Customer case notes and uploaded files recheck grant and disputed-job status in their persistence transaction. A rejected attachment removes its unlinked private upload.
- Payout confirmation requires PAY as well as BOOK. Website and native completion buttons honour server payment permission. Selecting a business or holding a provider role does not grant payment authority.
- The website service-history route now retains the selected business scope, matching its detail route. Personal dashboard deep links remain Personal.
- Direct bookings retain their existing availability restriction: the legacy rescheduling endpoint does not bypass a new availability check.

## External settlement boundary

Membership locks serialize permission changes against the creation of a settlement claim. Permission is checked again after external charge lookup and before requesting a transfer. Database finalization and reconciliation retain an already-authorised claim/remote result even if permission changes while Stripe responds. This is not atomic revocation across Stripe and PostgreSQL. A failed or uncertain attempt keeps its original claim and idempotency key for authorised owner/support recovery.

## Verification

The change adds 13 PostgreSQL lifecycle cases to the existing disposable-database suite: canonical job history/detail, primary BUYER staff identity, Personal/other-business isolation, read-time revocation, completion-code identity/audit, dispute notes, signed-evidence revocation, upload cleanup, payment-only release, shared review identity, charge-lookup revocation, settlement reconciliation, provider separation, default-off execution and legacy reschedule boundaries. Some cases cover multiple assertions.

Four controller tests verify customer/provider routing and actual actor identity, including mixed-role audit separation.

Two actual native component tests check the payment permission in both the rendered button and its handler. A website workspace test checks selected business propagation on history/detail and rejects mismatched token identity.

Database/CI results and exact head are recorded in PR #1061 and issue #1054. These synthetic tests do not constitute authenticated normal-app staff or real Stripe end-to-end acceptance.

## Still open

Shared chat delegation and full authenticated web/native staff journeys remain unverified. The existing staff execution flag remains false and owner permission controls continue to advertise preparation only. The additive audit-action constraint migration is prepared and exercised only on disposable test data. No production migration, deployment, main merge, app-store release or live payment activation is included.
