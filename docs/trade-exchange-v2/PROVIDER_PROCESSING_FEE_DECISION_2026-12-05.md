# Provider processing fees: director decision, 5 December 2026

## Authoritative decision

In the continuation after the previous conversation reached its limit, the director selected **"Deduct processing fees from providers as well"** in response to an explicit choice between providers keeping the full 91% or also paying processing fees. This resolves the earlier allocation conflict. Do not ask for this same decision again.

For new Trade Exchange commercial terms:

`provider net = agreed customer service price - CarMazium commission (9% of that price) - applicable payment processing fee`

The director subsequently confirmed **"Provider bears the retained processing fee"** when a customer payment is refunded and Stripe keeps that fee. Do not ask for this allocation again. Preserve the existing commission calculation on the remaining service value; record any retained processor fee separately. A full customer refund may leave a provider fee liability even when the service transfer is zero. It does not reduce the customer refund.

The processing charge is separate from CarMazium commission, with no invented rate or extra markup. The customer price is not increased by this instruction. Amounts already agreed on historical bookings must be preserved; the decision does not authorize retrospective deductions, debit of provider accounts, production activation or changes to unrelated auction/retail fees.

For example only, a GBP100 service with an independently established GBP1.70 processing fee would allocate GBP9 commission, GBP1.70 processing cost and GBP89.30 provider net. GBP1.70 is a hypothetical amount, not CarMazium's verified contracted rate.

## Implementation and release boundary

The current booking/checkout/refund pipeline records and checks immutable 9%/91% amounts. It must not be changed by globally subtracting a fee in splitMarketplaceGross: that helper also reconciles historical payments and refunds. Existing sandbox proofs describe that historical allocation and must remain accurate.

The future policy needs a version recorded with provider acceptance, quotation, booking and payment. Display gross price, commission, processing fee (or clearly identified estimate/pending amount) and provider net separately. Retrieve/bind the applicable charge fee to the canonical payment and original charge before final transfer; unavailable fee data must not silently become zero or permit a guessed final net transfer. Preserve a recoverable pending state and idempotent reconciliation.

Contracted pricing and fee scope remain unverified. Later owner confirmations establish that CarMazium remains not VAT registered and the supplier bears chargeback loss, including the outstanding principal/dispute-fee allocation. See SUPPLIER_CHARGEBACK_POLICY_2026-12-05.md. The owner decisions do not supply Connect account/payout/FX charges or the operational recovery method for liabilities. Do not silently classify these additional costs as processing charges. A complete reviewed versioned settlement/refund implementation and authenticated sandbox verification remain release blockers.

The marketplace preview now describes 9% commission plus processing fees. Its earnings illustration labels the 91% amount as **before processing fees**, not a final net payout. The money pipeline remains unchanged and production payments remain disabled while this policy is integrated.

## Implemented calculation component

`backend/src/services/marketplace-provider-fees.ts` implements the explicit `provider-processing-2026-12-05-v1` calculation. It requires confirmed fee/refund amounts, retains the agreed customer gross, calculates 9% commission on remaining service value, deducts the net retained processor fee, and separates non-negative provider transfer from any remaining provider liability. It does not estimate rates or treat missing fees as zero. The old splitMarketplaceGross helper is unchanged.

This pure component is not connected to booking, Stripe transfers, invoices or refund execution yet. Persisted acceptance/policy version, canonical fee reconciliation, liability recovery, disclosures and end-to-end acceptance remain required before enabling it.

## References reviewed

- [Stripe: collecting application fees with separate charges and transfers](https://docs.stripe.com/connect/marketplace/tasks/app-fees)
- [Stripe: refunds and disputes](https://docs.stripe.com/connect/marketplace/tasks/refunds-disputes)
- [Existing account-specific fee inspection](STRIPE_FEE_REVIEW_2026-12-05.md)

Stripe documentation supplies integration behavior, not the account's contracted fee schedule. The decision itself is user-provided; no payment or account setting was changed to record it.

## Verification

96 tests passed across the new provider-fee calculation, existing marketplace pricing, public platform knowledge and knowledge-drift suites; zero skipped. This includes 16 new fee-policy cases and an invariant matrix spanning penny rounding, full/partial refunds and maximum supported amounts. Backend TypeScript passed. The new preview wording passed web TypeScript in this continuation. These are calculation/source checks, not Stripe fee retrieval, provider acceptance, invoice issuance or payment-execution acceptance.
