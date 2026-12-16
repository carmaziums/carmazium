# Payment-bound provider fee accounting

5 December 2026. Continuation of draft PR #1061. No production deployment, database access, payment, refund, transfer, feature activation or account change.

## Behavior

Two additive private tables preserve the original payment policy and verified original processing fee. Inside payment creation, a marked quotation must match its immutable v2 owner receipt, provider capability, business owner, customer, booking and gross. The payment policy records the quotation, acceptance, allocation version, test/live mode and reviewed fee source before checkout. Existing unmarked historical payments retain their original allocation; charged records cannot acquire a retrospective policy.

The paid-payment handler now captures canonical fee evidence. It verifies the bound paid Checkout Session, successful GBP card PaymentIntent/charge and original balance transaction before writing immutable evidence. Reads occur outside locks; the job and payment are then locked and all bindings rechecked. Concurrent/repeated identical evidence is idempotent. Changed evidence requires manual reconciliation and cannot overwrite the original record. Unknown fee sources, wrong modes, changed payment identities, missing balance transactions and unreviewed fee components cannot become verified facts.

A five-minute retry scans at most 25 eligible paid/released/refunded payments without evidence, in keyset order. It advances past pending/error records, wraps after exhausting the list and prevents overlapping work within one process. Each Stripe retrieval has a four-second timeout and no automatic network retries. Multiple application instances can repeat read-only requests; database locks and immutable uniqueness protect writes. The worker does not move money or depend on new-booking activation flags. Unknown/unapproved and report-based fees remain outside this standard-card capture path.

Provider payment email wording for policy-bound records no longer promises a final 91% payout. Historical payment wording remains unchanged. New-policy quotation reservation/checkout remains blocked; release and administrator release/refund resolutions also reject marked quotations before money movement. This boundary is preserved after flag rollback.

## Verification

- Full local backend: 3,851 tests passed across 248 suites; 673 tests in 38 environment-gated suites skipped. PostgreSQL cases below ran explicitly, not as claimed passes in that skipped total.
- Real isolated PostgreSQL/Nest fee suite: 27 tests passed, including duplicate/concurrent capture, wrong receipt/payment/provider/source/mode, changed-reference races, immutable private history, original-fee preservation after refunds, paid-handler capture and delayed-fee retry.
- Focused paid-handler, reconciliation and checkout/release/refund boundary run: 54 tests passed across four suites. Counts overlap with other runs and must not be added as a unique total.
- Fresh disposable PostgreSQL regression: 153 existing marketplace cases passed, 14 external-network cases skipped; the fee suite also passed in that freshly prepared database. Only the exact owned database was removed afterward.
- Backend TypeScript, Prisma schema validation/client generation and 139 reviewed knowledge-source fingerprints passed.
- Twenty release-schema guards passed. The 18-migration rehearsal restores all 96 tables, including a synthetic accepted policy and original fee, then verifies privacy, history, payment bindings and cleanup. See [schema evidence](RELEASE_SCHEMA_PREFLIGHT.md).

All Stripe objects in these new accounting tests are synthetic stubs. No sandbox or live charge was created by them. The source QA database and existing work-in-progress were preserved. CI for the committed candidate is separate from these local results.

## Remaining release boundary

The original charge fee is not evidence of a refund fee credit, a dispute fee, recovered chargeback principal or a bank-payout cost. Final provider net settlement, retained-fee liability recovery, fee-credit reconciliation, chargeback recoveries and commission/provider invoices still require integration and complete application journeys. No automatic debit or cross-booking deduction is authorised by this component.

A fresh read-only account inspection found that Stripe Platform setup describes direct seller charges while this code uses platform charges followed by transfers. [The account review](STRIPE_FEE_REVIEW_2026-12-05.md) records the precise distinction and remaining contracted-fee evidence. Reconcile those facts before enabling the accepted fee policy; do not infer the real contract or flip the charging model from the setup page alone.

The additive tables are required before deploying this backend, including with new creation flags off. Preserve all historical data during any pause/rollback. Weighted compound acceptance remains 63.21%; these component passes do not establish 100% completion or permission to activate production.
