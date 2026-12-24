# Current continuation checkpoint — 5 December 2026

Existing draft PR [#1061](https://github.com/carmaziums/carmazium/pull/1061), branch feat/tradexchange-direct-bookings. No merge, production deployment, store upload or payment activation. Component verification remains **63.21% / 36.79% remaining**; compound gates stay open.

## 6 December update

The [confirmed sandbox refund path](CUSTOMER_SETTLEMENT_2026-12-06.md#confirmed-sandbox-refund-after-supplier-transfer) covers a first full or partial refund before or after transfer. The administrator explicitly approves any revised supplier transfer when resolving a held-payment dispute. It remains off pending verification.

See [sandbox event recording and administrator calculations](CUSTOMER_SETTLEMENT_2026-12-06.md#sandbox-reversal-recording-and-administrator-breakdown). Finish implementation before the wider test pass. Use the connected laptop and Android emulator for Android checks.

See [recorded transfer reversals](CUSTOMER_SETTLEMENT_2026-12-06.md#recorded-reversals-after-a-full-dispute-loss-6-december) for the private sandbox statement check. Live settlement remains disabled.

See [nearby provider and staff checks](NEARBY_AND_STAFF_2026-12-06.md) for Android build 100181, responsive search, business permissions and dispute review.

See [retail location and signed quote verification](RETAIL_LOCATION_AND_SIGNED_QUOTES_2026-12-06.md) for the latest isolated checks, the greeting fix and the remaining release limits.

### Location search and routing review

A full postcode cache could evict a search origin or provider while resolving another batch. Each request now keeps its own validated results. The failing full-cache case passed after the change. A concurrent refresh test also verifies that a later negative lookup remains effective for the next search. The targeted local discovery, radius, comparison and budget run passed 207 tests and skipped 63 optional cases.

The [Google Maps service terms](https://cloud.google.com/maps-platform/terms/maps-service-terms) permit certain identifier storage and limited coordinate caching. Section 20.3 does not establish permission to retain route distances indefinitely in immutable commercial quotations, backups or dispute records. Check the applicable agreement and obtain confirmation for those specific uses before enabling retained routes. [Routes policy](https://developers.google.com/maps/documentation/routes/policies).

The [billing guide](https://developers.google.com/maps/documentation/routes/usage-and-billing) counts matrix elements individually. The shared Redis counter reserves each element, geocode and ordinary route attempt. Its daily units do not guarantee a monetary ceiling. Confirm project quotas, other traffic, applicable rates, Redis persistence and no eviction before activation. Keep the additional spend target at zero until agreed otherwise.

[Postcodes.io licensing](https://postcodes.io/docs/licences/) requires separate commercial permission for Northern Ireland postcode data. Keep BT distance lookup disabled pending clearance. Existing GB search, private base approval and current address verification remain separate controls. No new acceptance credit or live switch change.

[Comparison and pagination verification](SHARED_JOURNEY_COMPARISON_VERIFICATION.md) covers price changes during routing and between pages. Updated clients ask customers to compare again if the price order changes. Older clients remain compatible. The full comparison acceptance criterion stays open.

Job details, completion emails, notifications and assistant guidance now distinguish customer confirmation from the conditional 48-hour legacy release. The API uses the settlement policy and withholds the private payment binding. Web and native clients avoid a deadline when an older direct-booking response lacks the rule. A recorded release does not establish delivery to a bank.

The completion code records finished work. Customer and provider instructions now explain that submitting it does not release payment. Delivery and inspection pages direct customers to their own terms.

The backend suite passed 3,889 tests and skipped 684. Local checks passed across 160 web and contract tests, 361 mobile and shared rendering tests, and 156 isolated PostgreSQL tests. The database run skipped 16 optional cases and removed its newly created database. These checks do not establish signed-app behaviour, external delivery, live pricing or release readiness. Keep the existing score and production restrictions. Recheck both completion notices and the provider and customer screens on the next signed candidate.

[Customer settlement and retry evidence](CUSTOMER_SETTLEMENT_2026-12-06.md) supersedes the earlier checkout-only limit for isolated customer-confirmed tests. Live restrictions remain unchanged.

## Latest refund decision and evidence

[Proportional refunds, versioned supplier consent and outstanding acceptance](PROPORTIONAL_REFUNDS_2026-12-05.md). A separate paid sandbox exercise verified both refunds and both supplier reversals. A second application-service exercise joined a £50 booking to £51.50 hosted Checkout, captured the fee and verified a direct sandbox refund. The earlier unpaid preview below is a different session.

## Customer service charge decision

The latest decision supersedes supplier-paid ordinary processing for future Trade Exchange bookings. Existing agreements, vehicle auctions, retail listings and seller incentives are unchanged. The new calculation adds 3% to the service price after discounts, minimums and any supplier VAT. It applies equally across payment methods, with no minimum, rounded once to the nearest penny (half up). The existing 9% commission applies only to the underlying service price.

For £100 the customer total is £103, the supplier allocation is £91 and CarMazium receives £9 commission and £3 service charge before costs. Treat the difference between the customer charge and actual ordinary costs as CarMazium's margin or shortfall. This is an implementation assumption. No second processing deduction or automatic top-up is made.

TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED defaults off. In preview, comparisons and saved estimates include the charge in the displayed total. Web and native breakdowns show the charge separately. The prior supplier processing agreement cannot be accepted in preview. Only the guarded local booking test can reserve these estimates. They cannot enter legacy checkout or settlement even after rollback. Keep live activation off. The following older checkpoints describe their respective historical policies.

Stripe sandbox verified the two GBP Checkout lines generated by the new builder (£100 and £3) and a £103 total. The session was expired unpaid. No bank transfer or live charge was tested. This isolated check does not connect the new builder to booking settlement.

Before activation, reconcile retained fees without double recovery, verify disclosures in signed clients, verify the test-only payment binding in the release candidate, and verify checkout, statements, refunds, disputes and transfers together. Confirm live Stripe costs and signed clients. No additional weighted acceptance credit.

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
