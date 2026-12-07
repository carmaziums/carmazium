# Connected payout observations

Disabled by default. No endpoint was registered with Stripe and no live settings changed.

For a future isolated rehearsal use a separate connected-account snapshot event destination at the API route POST /payments/webhook/connect-payouts. Keep the normal payment destination unchanged. Use the matching test platform key, a distinct TRADEXCHANGE_CONNECT_PAYOUT_WEBHOOK_SECRET and TRADEXCHANGE_PAYOUT_MONITOR_ENABLED=true only on the isolated host. Select payout.created, payout.updated, payout.paid, payout.failed and payout.canceled. Verify delivery logs. Disable the destination before disabling the receiver to avoid retries.

The receiver verifies the original bytes, checks mode, matches the current connected account to a supplier with an existing service transfer reference, and retrieves the payout in that account. Other modes and unrelated accounts are ignored. Failed reads, mismatched evidence, missing recipients and failed writes require redelivery. Recheck missed events for replaced accounts or transfers recorded after delivery.

Verified, undeleted administrators receive an in-app observation for each paid, failed or cancelled outcome. A deterministic notification key suppresses repeats while the row exists. A later failure after paid creates a separate warning. Notifications are historical observations and can expire. No email, push, automatic bank retry, booking update or proof of bank receipt is implied.

The reviewing administrator should check current status, reconcile included balance entries and fees, verify any replacement payout separately and record resolution. For failure, check destination restrictions through the authenticated Stripe Dashboard. Never repeat the original booking transfer to repair a bank payout. Never request bank credentials in messages.

Still required are named operational ownership, observed Stripe-origin delivery, alert receipt, outage replay, failed destination recovery and reconciliation against the actual fee arrangement. No acceptance credit is claimed for a simulated event.

References include [Connect webhooks](https://docs.stripe.com/connect/webhooks), [payout retrieval](https://docs.stripe.com/api/payouts/retrieve) and [connected payouts](https://docs.stripe.com/connect/manage-connected-account-payouts).
