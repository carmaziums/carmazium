# Late refund failure verification — 5 December 2026

A finalized refund can subsequently fail at Stripe. The old handler accepted refund events only while a refund claim remained active, leaving a finalized partial or full refund marked successful indefinitely. Two real PostgreSQL regressions reproduced this defect before the correction (2 failed, runner 5692). Both passed after the correction (runner 5600).

## Result

The corrected handler checks the canonical refund, its stored PaymentIntent, and its charge using the configured platform client. It verifies identities, metadata ownership, currency, amounts, charge/payment relationships, successful original payment, explicit matching test/live modes, and the saved Checkout mode when available. Refund objects do not have a livemode property; the canonical payment and charge supply that binding. Normal Checkout does not require PaymentIntent metadata.

A valid late failure records `stripeRefundStatus=failed` and one deterministic review note. Original and remaining allocations, refund/reversal identifiers, refund time, job status, cancellation explanation, and independent bank-dispute history remain intact. No second refund, transfer, or reversal is issued.

The administrator notification uses an existing durable deduplication key per payment/refund/administrator. A notification database failure propagates for webhook retry after the review is committed. An exact later canonical observation may retry that missing alert only when the sticky failed state and its deterministic note already exist. Repeated events neither add notes nor duplicate durable notifications. This does not promise exactly-once delivery by an external email or push transport.

Later canonical success, pending, requires-action, or canceled status does not automatically clear the recorded failure or authorize another money action. Explicit manual Stripe reconciliation remains necessary. The feature does not provide an automatic financial reset or invent a second-refund policy.

All administrator success paths reread the current job/payment while holding job-then-payment locks. They cannot report an old successful resolution, close an independent bank dispute, or append a new resolution note after a late failure wins the race. Existing completed operation history is retained. Resolution-note mirroring uses the same transaction and a savepoint so an optional mirror SQL error cannot abort a correctly recorded successful operation.

Customer and provider detail screens on web and native show an accessible refund-review warning using the server's refund status. Historical amounts remain visible with review labels. The saved Checkout-return banner and native provider next-step text no longer say a failed refund succeeded.

## Verification

| Evidence | Result |
| --- | --- |
| Real PostgreSQL audit suite | 121 passed, including 55 added regressions |
| Administrator operations unit suite | 32 passed |
| Payment-failure unit suite | 52 passed |
| Payment-hardening unit suite | 17 passed |
| Lifecycle-hardening unit suite | 8 passed |
| Final combined backend run | 230 passed, 5 suites, exit 0; runner 36952 |
| Backend TypeScript | Passed; runner 7512 |
| Four actual web/native detail-screen and helper tests | 24 passed |
| Existing payment-presentation tests | 5 passed |
| Web / native TypeScript | Passed; runners 29488 / 23252 |
| Diff whitespace checks | Passed |

The final backend run completed in 27.862 seconds of Jest time. Its only subsequent source change was a test-only TypeScript cast for the asynchronous Prisma spy; the backend typecheck then passed.

Coverage includes full and partial late failures before and after the original provider transfer; 26 canonical mismatch cases and receipt-mode mismatch; concurrent replays; notification persistence failure and later-status retries; independent disputed/canceled/expired history; canonical lookup rollback; stale core and administrator-wrapper races; active claim/finalization races; all automatic-resolution guards; exact known reversal replay and additional reversal escalation; and resolution mirror SQL failure/retry.

The UI's stale Checkout-return banner regression was also demonstrated failing before its narrow correction. UI runtime tests render the actual screen modules. The installed native bundle was deliberately not reloaded during another agent's authenticated session; this is not fresh physical-device end-to-end acceptance.

## Isolation and cleanup

Only the exact schema-only local PostgreSQL clone `carmazium_damage_qa_refund_failure_20261205` was used. Stripe, email, socket and push boundaries were synthetic; this task made no Stripe API writes and created no external payment objects. The source QA database was read only for before/after counts. Clone removal, temporary-helper cleanup and final file hashes are recorded in [the local evidence ledger](evidence/late-refund-failure-local.json).

No production flags, bank settings, accounts, fee policy, financial allocations, or database schema were changed. The existing case-entry and notification tables were reused.

## Scope still open

A real Stripe delayed refund-failure event has not been exercised by this slice. Earlier successful sandbox partial/full-refund cases remain separate evidence and were not repeated. External transport delivery, staffed manual reconciliation and incident ownership, fee/contract and cancellation policy, bank payout delivery, and the full commercial/payment acceptance matrix remain open. Unexpected or additional reversal alerts may still repeat; only the exact finalized known reversal and this refund-failure notification path have the stated deduplication evidence. No compound acceptance gate or project percentage is closed solely by these tests.

## Primary references

- [Stripe testing: failed refunds](https://docs.stripe.com/testing) — documents a refund initially succeeding and later becoming failed.
- [Stripe refund object](https://docs.stripe.com/api/refunds/object) — canonical identity, status, charge, payment, amount, and currency fields.
- [Stripe refunds](https://docs.stripe.com/refunds) — failed-refund lifecycle and the refund.failed event.

Read on 5 December 2026. These references establish payment behavior; they do not establish the owner's commercial policy.
