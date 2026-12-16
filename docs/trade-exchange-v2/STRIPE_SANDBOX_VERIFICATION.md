# Stripe sandbox protocol verification — 2 December 2026

## Verified scope

The existing Mazium sandbox was selected in the authorised laptop Chrome session. Stripe's visible sandbox banner and API account identity/balance `livemode: false` were both checked before test mutations. No live payment settings were changed.

A clearly labelled synthetic Express provider completed Stripe-hosted test onboarding using Stripe's test phone, test verification code, test identity values and test bank account. The API reported details submitted, payouts enabled, transfers active and no currently due requirements. This does not establish actual provider eligibility or live onboarding approval.

The opt-in runner `scripts/qa/tradexchange-stripe-sandbox.mjs` reused the existing compiled `splitMarketplaceGross` money function. Actual Stripe sandbox responses are recorded in `evidence/stripe-sandbox-protocol.json`.

| Check | Observed result |
| --- | --- |
| Customer test payment | GBP 200.00 succeeded |
| CarMazium allocation | GBP 18.00, calculated by existing integer 9% engine |
| Provider transfer | GBP 182.00, linked to the original charge |
| Payment retry | Same PaymentIntent; no duplicate charge |
| Transfer retry | Same transfer; no duplicate allocation |
| Transfer reversal | Full GBP 182.00 reversed; retry reused reversal |
| Customer refund | Full GBP 200.00 succeeded; retry reused refund |
| Declined test payment | `card_declined`, `requires_payment_method` |
| Unconfirmed payment cancellation | `canceled` |

A first run completed the operations but failed while writing evidence because Stripe had not yet populated the charge's balance transaction. The runner was corrected to tolerate an unavailable fee. Retrying with the same idempotency keys reused the existing operations; final charge/refund and transfer/reversal states were retrieved and verified. No duplicate simulation was created by that retry.

Stripe later reported a simulated GBP 6.50 processing fee for this test card, leaving GBP 11.50 of the platform allocation before any other costs or tax. This is sandbox data, NOT a verified UK live tariff or profitability approval. The provider's GBP 182.00 allocation was not reduced by that simulated processing fee.

## Payment security change

The signed service-checkout webhook, checkout retries, cancellation reconciliation and expiry reconciliation now share a validator that binds paid receipts to the stored checkout session, payment ID, job ID, customer ID, exact integer amount, GBP currency, payment mode, completed status and expected live/test environment before invoking the existing idempotent paid transition. Mismatches require reconciliation and do not settle a job.

Local verification: 177 tests passed across six payment, service lifecycle, reconciliation and knowledge-validation suites; backend TypeScript check passed. The broader initial sweep had 2,561 passing tests and two failures (a transient text-encoding problem and the required knowledge fingerprint refresh); both were corrected and their suites are included in the successful 177-test rerun. A clean full CI run remains the release gate. Tests cover successful receipt handling, amount/currency/session/environment mismatch, identity mismatch, unpaid/incomplete receipts, missing payment data and retry propagation. CI status is reported separately in the PR.

## Still required before activation

- Connect the verified direct-booking state machine to checkout and test the complete authenticated journey.
- Exercise actual signed webhook delivery and duplicate delivery, reconciliation paths, timeouts and capacity expiry against the isolated application database.
- Complete customer/provider completion evidence, refunds, disputes, bank payout handling and operational reconciliation.
- Verify actual contracted processing/Connect fees, tax and VAT treatment, cancellation/refund obligations, chargeback responsibility and net contribution.
- Verify account-level reputation consolidation described in ACCOUNT_REPUTATION_REQUIREMENTS.md.

No production migration, checkout flag, live payment activation or application-store change was performed. This is a Stripe protocol test, not end-to-end booking acceptance or commercial readiness.

Primary references: https://docs.stripe.com/connect/testing and https://docs.stripe.com/connect/separate-charges-and-transfers .
