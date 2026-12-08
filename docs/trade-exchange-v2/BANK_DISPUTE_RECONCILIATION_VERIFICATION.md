# Bank-dispute reconciliation verification — 4 December 2026

Development only, continuing draft PR #1061 and existing payment acceptance #1053.

## Defects reproduced and corrected

Four actual PostgreSQL cases failed against the preceding implementation: repeated canonical status rewrote audit timestamps and repeated administrator alerts; a duplicate won event reopened a locally resolved released job; a delayed discovery response overwrote a newer bank decision; and a bank update replaced the customer's dispute explanation.

The handler now uses the initial Stripe lookup only to discover the payment. It locks the service job in the same job-then-payment order used by settlement, rereads the local records, and retrieves canonical Stripe dispute state again while holding the lock. That second request has a four-second timeout and no SDK retry; the transaction has a ten-second timeout. Identity mismatches and API failures abort without changing the payment. Unchanged dispute ID/status makes no database write and does not reopen the job or repeat the alert. The existing customer explanation is retained.

Cancelled/expired jobs stay unchanged while the payment's bank-dispute fields can update. Changed bank state requires review; this handler does not automatically pay a provider, reverse a transfer or issue a refund. Administrator notification transport is mocked in these checks; transactional notification delivery remains outside this evidence.

## Local regression

- Ten new PostgreSQL cases passed, including an actual two-connection lock test. PostgreSQL reported the second transaction blocked by the first; its canonical Stripe read happened only after the first transaction released the job lock.
- Four affected services/payment unit suites passed 203 cases.
- Backend TypeScript and all 118 reviewed knowledge-source fingerprints passed.
- API responses in the ten database cases are simulated. The network fixture has a separate explicit opt-in.

The nine isolated database cases roll back their fixtures. The concurrency case creates owned synthetic rows and removes only those rows in its finally block; absence of the owned users is checked. Tests require the disposable local carmazium_damage_qa database on 127.0.0.1:5432. Preserved stage and production databases are excluded.

## External verification method

The existing authorised Stripe sandbox and its existing key are used, with account-ID and livemode checks before any payment creation. Keys remain in process memory. No key, account or webhook endpoint is created or rotated.

Windows application control blocked the existing Stripe CLI before either test charge was created in the first attempt. The protection was not bypassed. The repeatable network test therefore retrieves actual Stripe events through the API, signs their bytes locally with a disposable in-memory fixture secret, and posts them through the actual Nest PaymentsController, PaymentsService and ServicesService over loopback HTTP. This verifies the real sandbox API plus application HTTP signature/reconciliation behavior. It does **not** establish Stripe-origin webhook delivery.

The opt-in source is backend/src/services/bank-dispute.network.integration.spec.ts. Set TRADE_BANK_DISPUTE_NETWORK_TEST=1 and supply the existing sandbox STRIPE_SECRET_KEY and disposable DATABASE_URL/DIRECT_URL securely in memory. Ordinary CI skips both external cases; no external credential is required in CI. Never execute the old QA configuration script merely to recover configuration.

## Acceptance boundaries

No full chargeback workflow, genuine bank adjudication, post-transfer dispute recovery, bank payout, fee/VAT/net-contribution approval, real-address booking or physical handover is certified here. Notification delivery and the unrelated warranty event handler are excluded. Local identities, original paid-state bindings and the administrator-resolved replay state are synthetic.

#1053 remains open and uncredited. Weighted component acceptance stays **53.79% verified / 46.21% remaining**. No production deployment, migration, account change, live payment activation or store release.

## Reviewed Stripe documentation

- https://docs.stripe.com/webhooks — duplicate delivery and unspecified event ordering; canonical retrieval.
- https://docs.stripe.com/api/disputes/retrieve — canonical dispute/payment identity.
- https://docs.stripe.com/testing?testing-method=payment-methods#disputes — existing test PaymentMethod and simulated winning/losing evidence.

## Actual sandbox API results

Both external cases passed: one GBP 1.00 test payment with a simulated won dispute and one GBP 1.00 test payment with a simulated lost dispute. Real Stripe API reads confirmed non-live payment/dispute identity. Retrieved created/closed events passed through locally signed HTTP; tampering returned 400, duplicate closed and stale created delivery returned 201 without changing the finalized bank state or audit timestamps. Both jobs remained held for review, original 100/9/91 pence allocations and the customer's explanation were preserved, and no provider transfer was created. A synthetic local resolved state additionally stayed unchanged on repeated won delivery.

[Sanitized network evidence](evidence/bank-dispute-network.json) records the exact sandbox payment, dispute and event IDs. Both owned local fixture sets were deleted and user absence verified. The two tagged non-live Stripe payment/dispute histories remain in the existing sandbox; they are historical test evidence, not live transactions or deletable temporary storage objects. No customer identity or email was supplied to Stripe. Test runtime: two passed in 33.252 seconds. These external results are separate from simulated PostgreSQL and unit suites; do not add overlapping CI totals.

## Settlement regression and local schema

The combined new bank-dispute suite and existing settlement/audit suite passed **41 PostgreSQL cases**. This includes the ten new cases above and must not be added to them. The first broader run passed 40 and failed one existing listing fixture because the disposable QA database lacked the already-committed account partner notice columns. The existing additive 20261203170000_account_partner_notice migration was applied transactionally only to carmazium_damage_qa after checking the table/column were both absent. The complete 41-case rerun passed. No new migration was authored and preserved stage/production schemas were not touched.
