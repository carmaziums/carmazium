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


## Actual sandbox expiry continuation — 3 December 2026

The opt-in network case in marketplace-offerings.integration.spec.ts passed against the existing Stripe sandbox and disposable loopback PostgreSQL. It creates Checkout through the actual application booking/payment services, verifies the existing connected provider readiness, repeats checkout to confirm session reuse, then expires the unpaid session through Stripe. Stripe CLI forwards the actual signed event over HTTP into PaymentsService; the application retrieves current Stripe state before committing the failure.

- Payment PENDING → FAILED; job ACCEPTED → EXPIRED.
- Capacity changes from zero remaining to one; exactly one EXPIRED booking event.
- Actual duplicate HTTP delivery is accepted without further payment changes; altered bytes with the original signature return HTTP 400.
- Immutable quotation and £50 / £4.50 / £45.50 allocation are preserved.
- Canonical Stripe event retrieval confirms the same sandbox session and event.
- No charge was taken. No production write, deployment or live transaction occurred.

Evidence: [sandbox-checkout-expiry.json](evidence/sandbox-checkout-expiry.json). Credentials/signing secrets were held only in process memory. The owned forwarder and HTTP server stopped after testing.

This is an application-service/network expiry test with synthetic local identities, eligibility, route, address and price. It is not an authenticated customer browser failure journey, an asynchronous bank-payment failure, a refund/chargeback journey or a verified bank payout. Issue #1053 remains open and uncredited; weighted acceptance remains 47.95%.

To rerun, explicitly set TRADE_POSTGRES_TEST=1 and TRADE_STRIPE_NETWORK_TEST=1 on the disposable carmazium_damage_qa database, with securely supplied TRADE_STRIPE_TEST_KEY (test only), TRADE_STRIPE_TEST_ACCOUNT, TRADE_STRIPE_TEST_PROVIDER, and TRADE_STRIPE_CLI. Optional TRADE_STRIPE_EVIDENCE_PATH writes only the sanitized result. The test verifies account identity and livemode=false before external mutation. Ordinary CI skips this network case. Existing synthetic signature/failure/concurrency cases remain enabled in PostgreSQL CI.


## Actual sandbox refund matrix — 3 December 2026

Three opt-in application-service tests passed against actual Stripe test charges, refunds, transfers and reversal with disposable PostgreSQL:

| Case | Original charge | Refund | Provider remaining | Commission remaining | External result |
|---|---:|---:|---:|---:|---|
| Full refund before transfer | £50.00 | £50.00 | £0.00 | £0.00 | One successful refund; job cancelled |
| Partial refund before transfer | £50.00 | £20.00 | £27.30 | £2.70 | One successful refund and one source-linked transfer |
| Partial refund after transfer | £50.00 | £20.00 | £27.30 | £2.70 | £18.20 reversed from the original £45.50 source-linked transfer; one successful refund |

All three retrieve canonical Stripe refund/charge/transfer objects, confirm exactly one refund, reject duplicate application resolution without changing local settlement, and preserve the immutable quotation and original job agreement. Evidence files: [full-held](evidence/sandbox-refund-full-held.json), [partial-held](evidence/sandbox-refund-partial-held.json), [partial-released](evidence/sandbox-refund-partial-released.json).

The charge is made with Stripe's test payment method and bound to a synthetic local paid state before calling the actual dispute/admin-resolution services. Notifications are mocked. This does **not** test authenticated admin HTTP permissions, hosted Checkout-to-refund browser flow, chargeback handling, refund-webhook delivery, actual processing fees/VAT, or bank payout. No production identity, account or historical production record was changed. Repeated disposable fixtures reuse the same existing sandbox provider; only recognisably synthetic local bindings can be reassigned. No new Stripe account is created.

Secrets stayed in process memory; no new credential file was created. The tests are opt-in and skipped by ordinary CI. No additional weighted acceptance is credited; #1053 remains open.

## Lost Checkout creation response recovery — 3 December

A successful Stripe creation can be followed by a lost HTTP response or a failed local session-binding write. The existing pending payment then has no Checkout reference. Retrying near the deadline or cancelling could remain blocked despite a real session existing.

Direct-booking checkout retries and participant cancellation now attempt a read-only sandbox lookup for that unbound payment. Discovery uses the payment creation time, at most five pages of 100 Stripe sessions, and the existing payment metadata. It rejects multiple matches, wrong customer/job/type/money/currency/environment/deadline, incomplete pagination and network uncertainty. The unique match is retrieved again from Stripe before an atomic conditional binding update. Concurrent payment/status changes cannot be overwritten. Discovery never creates, expires, refunds or transfers anything itself.

The existing checkout or cancellation lifecycle then handles the bound session. A confirmed paid session must also reach the local PAID/RELEASED state before a paid redirect is returned. A recovered open session can be reused even when too little time remains to create another one. Cancellation can recover with new-booking flags disabled, expires the verified unpaid session and retains the original price/payment/history. Empty or uncertain discovery is not proof of non-payment and cannot release capacity.

Scope is an initial direct sandbox Checkout whose local session reference is missing. Legacy competitive booking behavior is unchanged. This does not add a general administrative reconciliation queue, automatically release unidentified attempts, or complete recovery for every possible replacement-session failure. No schema migration, production change or additional paid service was introduced.

Verification:
- 24 new bounded-discovery cases cover pagination, ambiguity, identity/money/deadline mismatches, live mode, canonical refresh, network failure and scan limits.
- 11 new actual PostgreSQL cases cover lost creation responses, failed local writes, concurrent retries, paid recovery, the new-session deadline threshold, cancellation with creation disabled, unresolved scans and competing payment changes.
- Four paid-redirect cases check local PENDING/FAILED/PAID/RELEASED outcomes.
- First affected unit run: 56 passed across three suites. Subsequent PostgreSQL + payment-hardening run: 98 passed across two suites, with four opt-in Stripe network tests skipped. These totals overlap and must not be added together. Backend TypeScript passed; final full CI is recorded in PR #1061.

Stripe API responses and injected failures in this new recovery suite are simulated. This is database/concurrency acceptance, not a new Stripe-network outage journey, authenticated browser checkout/refund acceptance or bank payout verification. Existing sandbox transaction evidence remains separate. #1053 stays open and uncredited; weighted acceptance remains 47.95%.

Reviewed official API behavior:
- https://docs.stripe.com/api/checkout/sessions/list
- https://docs.stripe.com/api/idempotent_requests

Knowledge-source review: existing TradeXchange facts remain accurate: sandbox-only preview, immutable allocations, recorded payment state, protected uncertain payments and retained legacy lifecycles. The recovery module and booking orchestrator are registered as reviewed sources; policy text and evaluation gates are unchanged.

## Actual sandbox missing-reference recovery

The opt-in network case passed on 3 December at 11:13 UTC using the existing sandbox and connected provider. The application created a real Stripe Checkout; the test deliberately discarded its successful response before the local binding write. The pending database payment therefore had no session reference. A retry found and canonically verified that exact session through the actual Stripe API, saved its binding and returned it. A further retry reused it. There was one application-level Checkout creation call.

Participant cancellation then expired that same real session through Stripe, recorded one cancellation, changed the local payment to FAILED and released one capacity slot. Duplicate cancellation made no additional transition. The immutable quotation and original agreed allocation were preserved. No charge was taken.

[Sanitized network evidence](evidence/sandbox-checkout-recovery.json). The source test is opt-in with TRADE_POSTGRES_TEST=1 and TRADE_STRIPE_NETWORK_TEST=1; the expected sandbox account, existing provider and test key must be supplied securely in process memory. Optional TRADE_STRIPE_EVIDENCE_PATH writes only the sanitized result. It is skipped in ordinary CI. Use the test-name filter `recovers a real sandbox Checkout after` to select just this no-charge case.

This verifies actual API creation/discovery/retrieval/expiry with deliberately injected local response loss. It does not represent a naturally occurring network outage, authenticated browser flow, signed-webhook delivery in this case, actual roads, real customer/provider eligibility or bank payout. The database booking and pricing setup remain synthetic. No production write, live payment, new Stripe account or commercial acceptance is claimed. Credentials were kept in memory, and the existing Stripe browser tab was returned to its sandbox dashboard.

## Final recovery-code CI

Source 37716ed492d4ed402c90977585d5a2baa51fedb6 passed all ten GitHub workflows. Backend: 2,780 tests passed in 213 suites; 227 environment/integration cases were skipped in that job. Separate disposable PostgreSQL job: 217 passed across 20 suites, five opt-in network cases skipped. Build, TypeScript, runtime-image security and nine-table checksum/RLS restore passed. Network recovery acceptance above was run separately on the authorised laptop; it is not counted among skipped CI cases as a CI pass. No production deployment occurred. The discovery suite contains 24 cases; four additional paid-state tests and 11 PostgreSQL cases are separate.

## Actual refund-webhook recovery and late-write race — 3 December

Two new opt-in network cases passed: full £50 held refund, and £20 partial held refund with one £27.30 source-linked provider transfer. Each deliberately discards the successful real refund-creation response. The claim remains locked until actual CLI-forwarded, Stripe-signed HTTP refund.created/refund.updated delivery reaches PaymentsService. Canonical refund/event/charge/transfer reads confirm the result. Replayed signed delivery leaves the finalized payment unchanged; altered bytes return 400; repeated admin resolution is rejected; immutable quotation and original agreed allocations remain unchanged.

The first network run failed an unchanged-row assertion and exposed a genuine concurrency bug: late asynchronous reference/status writes could mutate the finalized payment's audit timestamp. Conditional claim/amount updates now protect refund, reversal and settlement-reference writes. Two new real PostgreSQL races cover a late webhook and a late original creation response. No duplicate money movement was observed in the failing network run.

[Full refund evidence](evidence/sandbox-refund-webhook-full.json) · [Partial refund evidence](evidence/sandbox-refund-webhook-partial.json). Source: marketplace-refund-webhook.network-fixture.ts, selected by the existing marketplace integration suite. Use the existing explicit sandbox opt-in configuration and test-name filter `recovers a real sandbox refund .* from its signed HTTP`; ordinary CI skips the external cases. The local HTTP adapter invokes actual PaymentsService signature verification; identities, eligibility, routes, initial paid-state binding and admin service invocation are fixtures. Delivery is gated deliberately to reproduce lost-response ordering. No authenticated admin browser, natural outage, bank payout, chargeback or commercial fee/VAT acceptance is claimed.

After correction: two external cases passed (90 unrelated skipped); 31 settlement/audit PostgreSQL cases passed; 143 affected services/payment unit tests passed; the ordinary marketplace regression passed 81 cases (11 external skipped). Backend TypeScript/build passed. Do not add these overlapping scopes to historical/full-CI totals. #1053 stays open and uncredited; no production activation.

## Bank-dispute replay and concurrency — 4 December

Four reproduced PostgreSQL defects are corrected: duplicate audit/alert writes, duplicate won events reopening a locally resolved job, delayed canonical responses overwriting newer bank state, and loss of the customer's dispute explanation. The handler now locks the job, refreshes canonical Stripe state with a bounded request, checks identity and skips unchanged status. Ten database cases passed, including a real two-connection row-lock check; 203 focused services/payment unit tests and backend TypeScript passed.

Two actual Stripe sandbox API cases also passed (won/lost). Real events were retrieved, locally signed and posted through the actual Nest payment controller and reconciliation services. Duplicate/stale delivery preserved records, altered bytes returned 400, original allocations and customer reasons were retained, and no provider transfer was created. Windows application control blocked the existing CLI, so these cases do not claim Stripe-origin webhook delivery. Local fixtures were removed; tagged non-live Stripe histories are retained as test evidence.

[Verification, evidence and remaining limits](BANK_DISPUTE_RECONCILIATION_VERIFICATION.md). #1053 remains open and uncredited; **53.79% verified / 46.21% remaining**. Full chargeback handling, post-transfer recovery, payouts and commercial/VAT/fee approval remain outstanding. No production deployment, migration, account change, live activation or store release. Exact-head CI is recorded in existing PR #1061.
