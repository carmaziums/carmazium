# Direct-booking cancellation and paused-creation verification

3 December 2026 — development branch only.

## Implemented

- Participant history and direct-booking metadata no longer disappear when new marketplace/direct booking creation is disabled.
- New bookings and provider confirmations still require the creation flags. Pending direct bookings can be cancelled/declined by their authorised participants while creation is paused.
- A pending payment requires a stored Checkout session. The server retrieves it and confirms expiry before cancelling. Paid sessions require validated receipt reconciliation; processing, unknown, unreachable or missing-session states retain the booking and its capacity.
- Stripe calls occur before database locks. The transaction takes the capability/job locks and rereads ownership, job status, payment identity/status and checkout session. A payment webhook, replacement checkout or other state change cannot be overwritten.
- Cancellation retains provider identity, the immutable quotation, agreed price, 9%/91% allocation and existing payment receipt. The pending payment becomes FAILED; the booking becomes CANCELLED and receives one immutable event. Repeat cancellation does not create another event.
- The legacy change/cancellation route refuses direct bookings regardless of the creation flag. Existing historical bidding jobs retain their original rules.
- Unpaid direct-booking expiry continues while new creation is disabled.
- Reviewed support knowledge describes these boundaries and continues to state that checkout/live marketplace payments are disabled.

## Verification

- 19 new cancellation unit tests passed: customer/provider scope, duplicate cancellation, disabled creation, uncertain Stripe states, paid receipt mismatch/reconciliation and concurrent payment/session/booking changes.
- 34 real PostgreSQL marketplace tests passed, including preserved cancelled payment/price records, one cancellation event, release of capacity and a concurrent paid transition that retains capacity.
- Combined targeted run: 164 tests passed across six suites, followed by a successful backend build.
- Final metadata/legacy compatibility follow-up: 84 service and regression tests passed across three suites.
- Final backend TypeScript check passed. GitHub CI is reported separately in the PR.
- No additional migration was introduced by this change.

The PostgreSQL cancellation tests use a mocked Stripe adapter. They are not actual Stripe webhook delivery, hosted checkout, production cancellation or bank-payout acceptance. No new browser screenshots were produced for this backend change.

## Deployment dependency and remaining work

The additive marketplace booking schema MUST be present before this backend is deployed, including when new creation is disabled. Existing-record safety queries deliberately remain active independently of creation flags. Do not deploy this code against the old schema and treat the feature flag as a migration substitute. Production migration/rollback preflight remains required.

The existing legacy acceptance capacity guard still needs review for the creation-disabled case before activation. Paid cancellation/refund/dispute handling and failed/uncertain checkout recovery require complete end-to-end acceptance. Direct checkout creation, signed webhook delivery, actual routing/geographical acceptance, address privacy and native runtime verification remain open.

No production deployment, live payment activation, production record change or app-store release occurred during this work.
