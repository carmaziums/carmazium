# Supplier chargeback allocation and versioned consent

5 December 2026. Continuation of draft PR #1061. No production deployment, account mutation, payment, transfer, refund or activation.

## Confirmed commercial instructions

The director answered the outstanding chargeback allocation question: **"in case of charge back the supplier will bare the loss"**. This assigns the unrecovered chargeback principal and applicable dispute fees to the supplier. It supplements the already confirmed 9% CarMazium commission, provider-paid processing fees and provider liability for processing fees retained after refunds. CarMazium was reconfirmed not VAT registered on the same date. Do not ask these questions again.

A pending/challenged dispute is not treated as a final loss. Confirmed recoveries and fee credits must be reconciled without charging the same loss twice. The decision does not retroactively rewrite agreed historical bookings or itself authorise automatic bank debits or deductions from unrelated jobs. Actual costs must come from canonical evidence; no rate is invented.

## Implemented behavior

- The original v1 disclosure is retained byte for byte; SHA-256 b8ea1a91b06979f150058364f9abaa52e497695ef0c6ec2abfac1bfe5f6c5773.
- Current terms are provider-fees-2026-12-05-v2. Supplier chargeback responsibility and current platform VAT status are included. The processing allocation calculator retains its independent v1 algorithm identifier.
- A previous acceptance is not upgraded or overwritten. Owners must explicitly accept v2. Both immutable receipts remain stored; retries retain the original v2 receipt and timestamp.
- Website/native disclosure validation requires v2. An older client or stale document cannot silently accept changed terms.
- New default-off TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED prepares private quotation binding. Inside the existing catalogue authority transaction, the server looks up the current capability owner's canonical acceptance and stores its receipt ID, provider/actor identity, terms version/hash/time and allocation version in immutable quotation details.
- Customer quotation responses use the existing public allowlist; private acceptance details are excluded.
- This preparation flag does not enable settlement. Marked quotes cannot reserve capacity or enter legacy checkout, including after the flag is disabled. Checkout rejects before payment recovery, database payment writes or Stripe access. Unmarked historical obligations retain their existing path.

No migration/schema change was required for v2: the existing acceptance uniqueness is per provider/version, and quotation details are already immutable JSON. The previously verified 17-migration restore remains the schema baseline.

## Verification

- 71 focused backend tests passed across consent, version preservation, private quotation binding and catalogue/base-radius regression.
- 13 actual PostgreSQL/Nest HTTP tests passed, including separate v1/v2 rows, concurrent idempotency and capability-owner binding. Only the named disposable local database was used; authentication transport/Partner Agreement approval were synthetic.
- 44 checkout-boundary and platform-knowledge tests passed, including three marked-policy rejection cases before any payment/Stripe side effect.
- 12 website/native rendered acceptance tests passed, including rejection of the earlier document version.
- Product parity and 138 reviewed knowledge-source fingerprints passed.
- Backend, website and native TypeScript passed.
- The full local backend run passed 3,841 tests across 246 suites; 659 environment-gated tests in 38 suites were skipped. The new checkout-boundary tests were also run separately after creation. The 13 PostgreSQL/HTTP tests above were explicitly enabled and passed separately. CI checks for the resulting commit remain separate evidence.

Counts overlap with broader suites; do not add them to imply a unique total or complete end-to-end acceptance.

## Remaining work

This is consent and quotation preparation, not executable fee settlement. Payment-bound canonical fee persistence is now connected to the paid handler and a bounded retry sweep; see [subsequent accounting verification](PAYMENT_FEE_ACCOUNTING_VERIFICATION_2026-12-05.md). Final provider-net calculation, refund/returned-fee evidence, chargeback/recovery accounting, retained-fee liability collection, invoices and full authenticated lifecycle acceptance remain open. Contracted Stripe/Connect/payout/FX/dispute costs are still unverified. No live feature flag was changed. Weighted compound acceptance remains 63.21%; this work does not close a compound release gate.
