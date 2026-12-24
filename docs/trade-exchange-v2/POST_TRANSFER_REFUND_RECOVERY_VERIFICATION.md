# Post-transfer refund recovery — verified 5 December 2026

Two settlement defects were reproduced against an isolated PostgreSQL database and corrected.

- A delayed or repeated canonical provider-reversal event could reopen a completed partial refund as a dispute, or repeat an administrator alert after a full refund.
- An additional external provider reversal could be detected, yet a later held-settlement retry could still finalize the refund using the old provider balance.

## Corrected behavior

Reversal reconciliation locks the job and payment in that order, then reads current canonical Stripe evidence with bounded requests. A completed refund is left unchanged only when its original transfer, stored reversal, refund, payment intent, charge, amount, currency, destination, ownership metadata and remaining split agree. Missing or mismatching evidence remains subject to review.

Refund recovery checks the canonical provider balance before the refund request and again before database finalization. An extra reversal keeps the claim held; scheduled and administrator retries cannot create another refund or finalize the old balance. Refund and release finalization now use the same job-before-payment lock order.

Existing independent bank-dispute, cancellation and expiry history is preserved. A failed canonical lookup rolls back the reconciliation. Known exact completed-refund replays produce no new administrator alert. Unexpected reversal replays may still repeat a review alert; no durable fingerprint was added to suppress distinct unexpected financial changes.

## Verification

- **66 PostgreSQL audit tests passed**, including 35 new cases: partial/full late-event replay, 24 mismatched or malformed canonical-object cases, lost-response recovery, a real PostgreSQL writer-lock race, independent case history, lookup failure, held-refund retry and an additional reversal during the refund response.
- **105 existing service unit tests passed across the relevant runs.** The payment-hardening transaction mock was updated for the new explicit row-lock query; its 17 tests passed on rerun.
- Full backend TypeScript check passed.
- The single opt-in real sandbox recovery test passed, with all 160 other tests skipped by its exact test-name filter.

The local test summary and source fingerprints are in [post-transfer-refund-local-verification.json](evidence/post-transfer-refund-local-verification.json).

## Single real sandbox sequence

The fixture used one new synthetic booking and the existing synthetic connected provider. No production data or live payments were changed.

| Stage | Customer amount | Provider amount | Platform amount |
|---|---:|---:|---:|
| Original sandbox payment and source-linked transfer | £50.00 paid | £45.50 transferred | £4.50 |
| Accepted partial refund | £20.00 refunded | £18.20 reversed; £27.30 retained | £2.70 retained |
| Separate test cleanup | Remaining £30.00 refunded | Remaining £27.30 reversed | No simulated customer funds retained |

The successful reversal response was deliberately discarded. A canonical Stripe event, retrieved from the sandbox, recovered the held claim through a locally signed loopback HTTP request to the real PaymentsService webhook handler. Two later reversal replays and a refund-event replay left the settled database state, money counts and administrator-alert count unchanged. A modified signed payload returned HTTP 400. The quote and original booking agreement stayed unchanged.

Exactly one transfer, one reversal and one refund existed at the acceptance checkpoint. Cleanup created separately recorded remainder reversals/refunds; these are not counted as acceptance operations. Stripe histories were retained.

The sanitized trace is [sandbox-post-transfer-refund-recovery.json](evidence/sandbox-post-transfer-refund-recovery.json). The owned disposable database was removed and its absence verified. The preserved source database remained at 5,443 users and 1,805 service jobs.

## Scope of this evidence

The events originated in the real sandbox, but their HTTP delivery was locally signed; this is not evidence of Stripe-origin webhook delivery to a deployed endpoint. The administrator invocation and booking were synthetic. This does not verify an authenticated administrator browser journey, a real bank payout, bank chargeback adjudication, live processing fees or VAT, or a naturally occurring network outage.

The 9%/91% split remains the existing test contract while the commercial allocation decision is pending. This checkpoint supplies recovery evidence and does not by itself close the complete payment/commercial acceptance criterion.
