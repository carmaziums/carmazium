# Direct booking sandbox checkout

3 December 2026. Development branch only; not production acceptance.

## Implemented

- Existing customer booking panel starts authenticated, rate-limited sandbox checkout. The existing service job, payment row, Stripe Checkout metadata and signed webhook handler are reused.
- Checkout requires the marketplace, direct booking and separate sandbox flags, a test Stripe key, an API balance response with livemode=false, and a ready existing connected provider account.
- Ownership, provider confirmation, payment deadline, current capability/insurance eligibility and the original reserved window are checked. The stored quotation, job and payment must agree on gross price and the fixed 9% / 91% allocation. No client amount is trusted.
- Capability/job locks serialize payment creation; concurrent requests reuse the unique payment and Stripe idempotency key. Stripe calls remain outside database locks.
- Checkout expiry stays within the booking deadline. New sessions need at least 30 minutes, with a one-minute margin before the first payment row is created. Adaptive currency pricing is disabled for this fixed-GBP sandbox flow.
- Session identity, customer, job, payment, mode, amount, currency and environment are validated before reuse. A paid retry uses existing receipt reconciliation.
- Conditional session persistence cannot reset PAID or RELEASED to PENDING. Cancellation/state conflicts cannot return a new checkout URL.
- Customer and provider panels label sandbox testing explicitly. No real service is authorised. Existing payment notifications now use direct-booking wording.
- No new schema, separate account, rating system or payment infrastructure is introduced.

## Verified evidence

- Combined targeted run: **229 tests passed across eight suites**, including **46 real PostgreSQL marketplace tests**. Backend TypeScript and Nest build passed (587 files compiled).
- Follow-up payment race cases: **13 payment-hardening tests passed**, including three new cases for PAID, RELEASED and cancellation races. These add three distinct cases to the combined run.
- Frontend TypeScript, reviewed-knowledge validation and git whitespace checks passed before this documentation update.
- Database checkout tests use a mocked Stripe session adapter: concurrent requests, owner/provider/customer separation, confirmation, disabled flags, live-key/live-API rejection, provider readiness, expired insurance/deadlines, tampered prices, exact allocation, paid retry and session mismatch.
- The signed-webhook test uses the real Stripe SDK signature verifier and application webhook/payment handler against isolated PostgreSQL. A locally generated signature is accepted, altered raw bytes are rejected, and duplicate delivery does not mutate the paid record again.
- Additional payment race tests use mocks. They do not establish Stripe network delivery or a real bank payout.

## Not yet verified / activation gates

At the initial implementation checkpoint, hosted Checkout and network webhook delivery were unverified because Stripe was signed out. The director restored access. The subsequent integrated delivery checkout, signed HTTP webhook, completion and source-linked sandbox transfer passed; see [HOSTED_CHECKOUT_VERIFICATION.md](HOSTED_CHECKOUT_VERIFICATION.md). Broader payment acceptance remains open. No test credential is committed.

The earlier sandbox protocol evidence remains separate: test charge, source-linked transfer, refund and reversal are not substitutes for integrated application acceptance.

Still required: uncertain/missing-session reconciliation, asynchronous failed payment handling, complete paid cancellation/refund/dispute/completion/payout journeys, production migration and rollback preflight, real routing/privacy acceptance, native application checks, and approved processing-cost/VAT/commission arrangements. No live checkout is enabled by this implementation.

All new activation flags remain false by default. No production deployment, live payment, production migration or store release occurred. The weighted acceptance tracker remains **43.67% credited / 56.33% remaining**; these isolated tests do not pass the compound end-to-end payment requirement.
