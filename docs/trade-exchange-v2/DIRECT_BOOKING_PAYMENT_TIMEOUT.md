# Direct-booking payment timeout verification

Verified on the isolated development database on 3 December 2026. This is a prerequisite for connecting direct bookings to checkout; it does not activate checkout or live payments.

## Behaviour

The existing payment lifecycle now distinguishes historical accepted quotations from fixed-price direct bookings. Historical jobs retain their original reopening behaviour. Direct bookings use their stored payment deadline and become EXPIRED, never OPEN.

Before releasing capacity, the lifecycle retrieves the existing Stripe Checkout session. It expires an open session and requires Stripe to confirm expiry. Paid sessions are validated against the stored receipt and reconciled through the existing paid transition. Processing, unknown, missing-session and unreachable states retain the booking and capacity.

The transaction locks the existing job, rechecks payment status/session and the direct booking deadline, retains the service payment as FAILED, and adds one immutable EXPIRED event. It preserves the provider identity, agreed price, commission and provider allocation. No competitive quotation is created/reactivated. Customer/provider notifications describe expiry rather than reopening for bids.

## Evidence

- 18 lifecycle unit tests passed, including paid webhook/session replacement/changed-deadline races and uncertain remote responses.
- 32 real PostgreSQL marketplace integration tests passed. The added test creates a direct booking, attaches a synthetic pending checkout record, verifies occupied capacity, expires it through the actual lifecycle transaction, and verifies preserved price/payment history, one event and released capacity. A second run changes nothing.
- Backend TypeScript check passed; reviewed knowledge fingerprints passed.
- The integration Stripe adapter is mocked. This test is not evidence of a real Stripe webhook delivery, hosted checkout completion or bank payout.
- Test setup initially omitted the mandatory commission rate and reused a synthetic checkout ID. Both were corrected; scans are scoped to this test's job to avoid unrelated retained QA records.

## Rollout and remaining work

This code requires the additive marketplace booking schema before deployment. It changes no migration or production flag. Production has not been changed by this commit.

Direct booking checkout creation, pending-payment cancellation, authenticated hosted-checkout/webhook journeys, completion, refund/dispute/payout acceptance and native runtime verification remain release requirements. Keep direct booking payments disabled until those checks pass.

The legacy cancellation/change endpoint and read metadata still depend on the direct-booking feature flag. Before enabling payments, protect existing direct booking history even if a creation flag is subsequently disabled; cancellation must never clear its price or delete its payment record. This is tracked as an activation blocker, not treated as complete.

Unified rating commit fa468d6ac24df9f0f2ee5abbfec7340fb09801f9 passed all nine GitHub workflows (including Backend CI, Release Certification, Web Listing, parity and provider guards). The subsequent timeout change needs its own CI.
