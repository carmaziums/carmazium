# Canonical processing-fee evidence component

5 December 2026. Continues the approved [provider-paid fee decision](PROVIDER_PROCESSING_FEE_DECISION_2026-12-05.md). This is a read-only settlement prerequisite, not an activated payment policy or a completed settlement/refund pipeline.

`backend/src/payments/service-processing-fee-evidence.ts` accepts an immutable payment binding and an explicitly reviewed server-side fee-source classification. It reuses the existing paid Checkout receipt validator, checks the recorded PaymentIntent, then reads its expanded original charge and balance transaction. It binds identifiers, customer/job/payment metadata on Checkout, amount, currency, capture status and test/live environment. The existing Checkout flow need not duplicate its metadata onto the PaymentIntent.

Only a reviewed standard GBP card balance-transaction fee source is supported. The fee breakdown must sum exactly to the canonical fee; net must equal gross minus fee. Unknown fee components, tax, pass-through charges, foreign exchange, application fees, destination transfers and unsupported methods require review. No rate is estimated. A genuinely confirmed zero is accepted only after the same source and receipt checks; an unverified account model never implies zero costs.

A missing asynchronous balance transaction stays pending. A failed Stripe read returns a recoverable pending result without upstream private details. Unknown or inconsistent evidence requires review. Historical null policy is returned unchanged before any API read. The result contains only the original fee; returned processing fees, chargebacks, payout costs and liability recovery require separate evidence and cannot be inferred from a customer refund.

## Validation

All 76 tests passed across canonical fee evidence, the existing provider-allocation calculator and Checkout receipt binding. Tests include swapped identities/references, unpaid/partial receipts, currency/environment changes, missing/unexpanded asynchronous data, unavailable network reads, arithmetic inconsistencies, unreviewed fee components, historical policy preservation and zero-fee controls. Full-refund allocation using the bound original fee yields zero transfer and the retained provider liability, without reducing the customer refund. Backend TypeScript passed.

No Stripe network call, payment, refund, transfer, account change or database write was performed by this test run. No endpoint or settlement caller currently invokes the new reader. Its typed approvedFeeSource is a future server configuration dependency, not proof that the account's pricing model has been reviewed. Provider acceptance/policy persistence, canonical fee storage/recovery under locks, invoices, refund-fee credits, operational liability recovery and authenticated sandbox lifecycle tests remain open. No weighted completion or production flag changed.

## Primary sources reviewed

- [Stripe expanded payment fee evidence](https://docs.stripe.com/expand/use-cases): processing fees can arrive after capture; asynchronous balance-transaction availability must be handled. IC+ fee evidence uses payment-fee reports instead.
- [Balance transaction object](https://docs.stripe.com/api/balance_transactions/object): canonical gross/fee/net and source linkage.
- [Separate charges and transfers](https://docs.stripe.com/connect/separate-charges-and-transfers?platform=web&integration=checkout&ui=stripe-hosted): preserve the existing platform-charge/source-linked-transfer arrangement. No new integration or connected account was created.

These documents establish API behaviour, not CarMazium's negotiated pricing, VAT position or fee scope. Existing Stripe SDK and account integration were preserved as instructed.
