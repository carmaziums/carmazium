# Current continuation checkpoint — 5 December 2026

Existing draft PR [#1061](https://github.com/carmaziums/carmazium/pull/1061), branch feat/tradexchange-direct-bookings. No merge, production deployment, store upload or payment activation. Component verification remains **63.21% / 36.79% remaining**; compound gates stay open.

## Private supplier statement

The web and native job detail screens can now show a timestamped GBP statement to the accepting supplier owner in the guarded local sandbox. It uses the reconciled payment, commission after credits, retained fees, net share, transfers, reversals and recorded repayments. A transfer reduces the outstanding balance. It does not prove bank delivery. A negative difference requires review and triggers no collection.

The job endpoint disables response caching. Staff, customers and other suppliers receive no statement. The owner projection excludes administrative notes, receipt identifiers and processor references. Incomplete evidence, a mismatch against the original full net transfer or a retained fee on a won dispute withholds the balance. The latter remains a policy decision. No new terms were accepted on anyone's behalf.

Coverage includes disposable database checks and rendered web/native fixtures. Signed device verification, production statements, invoice delivery, live pricing and bank reconciliation remain open. This partial work adds no weighted acceptance credit.

## Latest local sandbox verification

[Supplier net transfer and retry](NET_RELEASE_SANDBOX_2026-12-05.md) supersedes earlier blanket reservation and release restrictions only for the guarded local test path. Live restrictions remain in force.

## Private commission previews

[Sandbox commission records](COMMISSION_PREVIEWS_2026-12-05.md) preserve the original billing identity and link incremental credits and restored commission. No production documents are issued. The weighted score remains unchanged.

## External supplier receipts

Administrators can now record cleared bank receipts against a verified negative balance and correct mistakes without deleting history. [Controls and remaining limits](SUPPLIER_RECEIPTS_2026-12-05.md). The acceptance score and production restrictions above remain unchanged.

## Latest supplier decision and administrator review

The director confirmed commission reversal on finally lost chargeback principal. Current consent is v3. The administrator can review the supplier difference after verified transfers and reversals. This supersedes earlier v2 references below. [Calculation, tests and limits](CHARGEBACK_COMMISSION_REVIEW_2026-12-05.md). No collection, invoice or release was activated.

## Completed continuation

- Canonical fee evidence reader at 206b123b1 validates paid receipt, charge and balance-transaction bindings. Unknown/unreviewed fees remain pending/review; no estimated fee is treated as actual.
- Explicit provider fee acknowledgement at 8eefb2d7811f33ddced36c0feae13af353eebee5: owner-bound immutable receipt with server document/hash/version/time, private endpoints and default-off web/native UI. Repeats are idempotent; account-switch, staff, deleted/unverified-owner and stale-document requests are rejected. All 13 PR workflows passed at this commit.
- Release rehearsal correction at 7b1c1da78cc791675547e20b531d61ce45a4a250: 17 candidate migrations and 94 tables restored, including one synthetic fee receipt. Original history, private access and sequence state preserved. Ten immutable-write probes and five prerequisite probes pass. Twenty release-schema tests and eleven actual PostgreSQL/HTTP consent tests pass. No production database touched.
- Signed Android source653114341 installed only as uk.carmazium.qa. Corrected denied-request count, Personal/Work separation and fixed-price provider overview verified in ordinary navigation. Existing production app preserved. [Detailed evidence](SIGNED_APP_SCREEN_VERIFICATION_2026-12-05.md).
- Fresh authenticated Apple Apps page shows CarMazium iOS1.0.2 Waiting for Review. Microsoft Partner Center Apps and games shows CarMazium In the Microsoft Store. Access is established; do not reask for these sign-ins without a newly observed wall. The subsequent read-only detail check confirms Apple build14, 174 territories available on release and mainland China unavailable; Microsoft live Submission1 (26 November) contains preferred v1.0.2.0 and fallback v1.0.0.0. No store setting changed.

## Decisions already settled

Providers bear 9% commission plus processing fees, including processing fees retained after a refund. Staff need explicit owner grants. Historical agreed allocations remain unchanged. Never reask these decisions.

## Pending decisions and dependencies

The owner confirmed on 5 December that CarMazium is **still not VAT registered**. This supersedes the previous dated-only VAT fact; see [record and invoicing boundary](PLATFORM_VAT_CONFIRMATION_2026-12-05.md). Do not reask. The director then confirmed that the supplier bears chargeback loss, resolving the outstanding unrecovered-principal/dispute-fee question. The new v2 provider document requires fresh explicit acceptance; v1 receipts remain unchanged. Do not reask this decision.

Actual contracted card/Connect/payout/FX/refund/dispute rates and classification remain unverified. A fresh authenticated Stripe setup page describes direct seller charges and seller-paid processing, while this integration uses platform charges plus later transfers. Reconcile this account/setup discrepancy before activation; do not change the account silently. [Read-only review](STRIPE_FEE_REVIEW_2026-12-05.md). Public prices, a minimum charge, sandbox fees and empty fee reports do not establish the contract. Real eligible provider and operating-base continuity, geography/data-retention rights, full authenticated native checkout/completion/refund/dispute/payout journeys and monitored staging/cutover remain open. [Full acceptance map](REMAINING_ACCEPTANCE_2026-12-05.md).

Current consent now binds privately into new quotations only under the default-off preparation flag. Only the guarded local sandbox may reserve marked quotations. Legacy checkout stays blocked after flag rollback. Web and native labels now distinguish the pre-processing share from settlement. Production statements still need delivery and testing. Private payment policy binding and immutable original-fee capture are now connected to payment creation and the paid-payment handler, with a bounded retry sweep. They remain preparatory: final net settlement, refund credits, chargeback recovery and invoices are not yet executable under the new policy. See [payment accounting verification](PAYMENT_FEE_ACCOUNTING_VERIFICATION_2026-12-05.md). All relevant activation flags stay off. Passing these components does not complete the changed commercial policy or justify enabling payments.

See [supplier chargeback decision and verification](SUPPLIER_CHARGEBACK_POLICY_2026-12-05.md) for this continuation. No payment or live flag was changed.

## Preserved workspace

The earlier checkout harness/cleanup/storage/boundary files, its three-line backend workflow addition, release-web performance note, click-count report and older untracked evidence remain unfinished working-tree material. Preserve them; do not reset or blindly stage them. Their checkout plan predates the new fee decision and must not be executed as current-policy acceptance without reconciliation.

The signed QA client uses the exact archived 1ec256062 backend and the existing isolated normal-app database. The 15:15 UTC host lease ends around 16:00 UTC; it shuts itself down. Four jobs and no payments are preserved, with revoked staff permission revision3. Provider pricing was read but not changed during this signed-screen continuation. The receipt-test database is separate. Secrets remain in private local credential helpers and must never be printed or committed.
