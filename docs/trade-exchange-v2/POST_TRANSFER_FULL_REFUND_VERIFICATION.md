# Full refund after provider transfer — 5 December 2026

One distinct real Stripe sandbox scenario passed using the existing synthetic provider and a fresh local PostgreSQL clone. A £50 charge was transferred as a £45.50 provider share, then fully refunded through the application settlement service. No production setting changed.

Evidence: [sanitized run ledger](evidence/sandbox-post-transfer-full-refund.json). This is separate from the completed [partial-refund recovery verification](POST_TRANSFER_REFUND_RECOVERY_VERIFICATION.md); that earlier run and its evidence were not repeated or changed.

## Observed result

| Step | Verified result |
| --- | --- |
| Charge | One successful £50 GBP sandbox payment |
| Provider transfer | One £45.50 transfer linked to the original charge |
| Injected failure | Stripe successfully reversed £45.50; the fixture deliberately discarded that response |
| Recovery | The actual canonical `transfer.reversed` event was retrieved, locally signed and sent to loopback HTTP through `PaymentsService` |
| Final settlement | One successful £50 refund; payment `REFUNDED`, job `CANCELLED`, remaining provider and platform shares both zero |
| Late delivery | Two further reversal-event deliveries and a refund-event delivery returned 200 without another refund, transfer, reversal, state change or admin alert |
| Tampering | Modified payload returned 400 |
| History | Original quotation and agreed £50/£4.50/£45.50 split remained unchanged |
| Repeated admin resolution | Rejected without changing the completed state |

The full refund and full reversal were the cleanup. No additional cleanup money operation was needed. Stripe's immutable test histories remain; customer refund totals £50 and the provider transfer has zero remaining value. These are service split assertions, not evidence of contracted Stripe fees.

## Validation and isolation

The opt-in network test passed once: **1 passed, 161 skipped, exit 0**, Jest runtime 38.531 seconds. TypeScript passed. With network flags absent the integration suite skipped all 162 tests and exited 0. The new fixture and exact database allowlist entry remain disabled by default.

The owned clone started with zero users and jobs and was dropped after the successful run; database absence was verified. Source database counts remained 5,443 users and 1,805 service jobs. Twelve owned temporary helper files were removed. The existing test key was kept in process memory, never written to a file or printed, and its browser page was hidden after use. No new key or connected account was created.

## Remaining limits

This proves the full-after-transfer service recovery path, with an injected lost response and locally signed delivery of real sandbox events. It does not prove an authenticated admin browser action, Stripe-origin webhook delivery, a natural outage, bank chargeback adjudication, live fees/VAT or real-bank delivery. Exact completed reversal replays are silent; repeated unexpected reversals may still generate repeated manual-review alerts. The full payment/event matrix remains open.

The separate [payout operational preflight](PAYOUT_OPERATIONAL_PREFLIGHT_2026-12-05.md) is read-only. No payout, bank detail or payout schedule was changed.
