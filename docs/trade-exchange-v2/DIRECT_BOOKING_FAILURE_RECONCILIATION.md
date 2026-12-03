# Direct-booking payment failure reconciliation

3 December 2026. Existing draft PR #1061; advances #1053 without completing its compound acceptance gate.

## Problem and resulting behavior

The signed webhook handled checkout expiry and delayed payment failure for retail transactions, but did not reconcile SERVICE_JOB direct bookings. A completed Checkout whose delayed payment failed could remain pending with capacity held indefinitely.

The existing webhook now dispatches service failures to the existing direct-booking service. Historical competitive bookings keep their existing lifecycle. New-booking activation flags do not disable reconciliation of existing obligations.

- Validate the signed event's session, payment, booking, customer, amount, GBP currency and test/live environment against the stored payment.
- Retrieve current Stripe session state before any database mutation. A newer paid session follows the existing verified receipt/markPaid path. Check that funds actually reached a paid/released local state; otherwise return a reconciliation error.
- Expiry requires a closed, unpaid session. Delayed failure requires a completed, unpaid session with its bound PaymentIntent.
- Any PaymentIntent must have the correct identity, amount, currency and environment, zero received funds, and canceled or requires_payment_method status. A completed failed payment also requires recorded failure evidence unless canceled.
- Open/retryable card declines, processing/succeeded/unknown intents, inconsistent identity/money, network uncertainty and missing required evidence preserve the reservation and return an error for webhook retry.
- Lock the job, reread payment/booking/session state, then atomically mark the payment FAILED, expire the booking and append one existing EXPIRED audit event. Concurrent paid/canceled changes are not overwritten.
- Original prices, fee allocation, quotation, provider, payment/session references and booking history remain. Nothing returns to competitive bidding. Repeated failure delivery changes neither timestamps nor event count.
- Expired booking copy explains that customers must check current availability and obtain a new quotation.

No new payment tables, identity, ratings, migrations, paid services or production flags were introduced. No PaymentIntent cancellation API is called: Checkout-owned intents have cancellation restrictions; this implementation verifies the existing terminal failure instead.

## Verification

- 195 tests passed across five affected payment/cancellation/lifecycle suites.
- The added newer-funds/cancellation race check brought the failure suite to 52 passing tests. This adds one distinct case, for 196 distinct affected unit checks; overlapping reruns are not summed.
- All 52 real PostgreSQL marketplace integration cases passed, including five new failure cases:
  - locally signed session-expiry and asynchronous-failure events; tampered signature rejection;
  - concurrent duplicate delivery produces one expiry event, preserves quotation/payment history and releases one capacity slot;
  - processing/succeeded contradictions retain actual database reservations;
  - a paid transition that wins the job lock remains paid, with capacity retained.
- Backend TypeScript passed; Nest build compiled 588 files before the final additional paid-state readback. Final-head CI checks the complete committed state.
- PostgreSQL used only the existing disposable carmazium_damage_qa database. The separate preserved hosted-checkout evidence database and pre-existing PostgreSQL process were not removed.
- Stripe API responses in these new tests are mocked; signatures use the real SDK verifier locally. This is not a network-delivered Stripe sandbox failure journey.

The preceding routing commit e9e29dfc65faf83da9cb4ffc4f6d2cebf70447ca passed all nine GitHub workflows. Current payment commit CI is recorded separately in the existing PR.

## Outstanding acceptance

Real hosted sandbox decline/delayed-failure/expiry journeys, uncertain Checkout creation recovery, refunds, chargebacks, full disputes, bank payouts, reconciliation monitoring and approved commercial/VAT terms remain required. No live payment, production deployment, database migration or native/store release occurred. Weighted programme component acceptance remains 47.95% credited / 52.05% remaining; #1053 stays open and uncredited.

Stripe references reviewed on 3 December 2026:
- https://docs.stripe.com/payments/checkout/fulfill-orders
- https://docs.stripe.com/api/payment_intents/cancel

## Knowledge-source review after full CI

The first full CI run on 456969f4 passed 2,726 backend tests but failed the existing knowledge-source fingerprint check for payments.service.ts. Reviewed the payment webhook change against the checkout-and-platform-payments and tradexchange-jobs knowledge topics before refreshing the fingerprint. Existing facts remain accurate: exact receipt binding is required; uncertain payments require reconciliation rather than another payment or a promised refund; the direct-booking preview is gated and live marketplace payments are disabled. Retail failure handling and legacy service lifecycles remain unchanged. This addition only reconciles verified closed, unpaid direct-booking sessions. No new customer-facing MaziuM policy or commercial availability claim is needed. Refreshed the reviewed source manifest without changing prompts, model configuration, retrieval facts or evaluation gates. Final-head CI results are recorded on PR #1061.
