# Connected payout observations

Disabled by default. No endpoint was registered with Stripe and no live settings changed.

For a future isolated rehearsal use a separate connected-account snapshot event destination at the API route POST /payments/webhook/connect-payouts. Keep the normal payment destination unchanged. Use the matching test platform key, a distinct TRADEXCHANGE_CONNECT_PAYOUT_WEBHOOK_SECRET and TRADEXCHANGE_PAYOUT_MONITOR_ENABLED=true only on the isolated host. Select payout.created, payout.updated, payout.paid, payout.failed and payout.canceled. Verify delivery logs. Disable the destination before disabling the receiver to avoid retries.

The receiver verifies the original bytes, checks mode, matches the current connected account to a supplier with an existing service transfer reference, and retrieves the payout in that account. Other modes and unrelated accounts are ignored. Failed reads, mismatched evidence, missing recipients and failed writes require redelivery. Recheck missed events for replaced accounts or transfers recorded after delivery.

Verified, undeleted administrators receive an in-app observation for each paid, failed or cancelled outcome. A deterministic notification key suppresses repeats while the row exists. A later failure after paid creates a separate warning. Notifications are historical observations and can expire. No email, push, automatic bank retry, booking update or proof of bank receipt is implied.

The reviewing administrator should check current status, reconcile included balance entries and fees, verify any replacement payout separately and record resolution. For failure, check destination restrictions through the authenticated Stripe Dashboard. Never repeat the original booking transfer to repair a bank payout. Never request bank credentials in messages.

Still required are named operational ownership, observed Stripe-origin delivery, alert receipt, outage replay, failed destination recovery and reconciliation against the actual fee arrangement. No acceptance credit is claimed for a simulated event.

References include [Connect webhooks](https://docs.stripe.com/connect/webhooks), [payout retrieval](https://docs.stripe.com/api/payouts/retrieve) and [connected payouts](https://docs.stripe.com/connect/manage-connected-account-payouts).

## Checking a booking against an automatic payout, 8 December

The separate TRADEXCHANGE_PAYOUT_MATCH_ENABLED switch defaults off. When enabled, an administrator can enter a payout reference on a transferred job. This also works if a notification was missed. The application derives the destination account from the supplier and verifies the stored transfer, booking metadata, payment intent and original charge. It rejects conflicting transfer references and account changes.

The lookup checks up to five pages of 100 Stripe balance entries in that connected account. It requires completed automatic payout reconciliation and an available GBP credit matching the transfer destination payment and amount. It reads payout status and the local binding again before returning a result. Only the requested reference, mode, timestamp, original credit and reported payout status reach the administrator. No balance entry, bank details or unrelated job information is returned. No settlement or notification is written.

A match identifies a historical credit. Reversals, deductions and other entries can affect the amount sent. Failed or cancelled payouts require follow-up. Check the bank separately for receipt. Manual payouts, larger histories without a match in the first 500 entries, changed accounts and unavailable evidence require Stripe review. Never repeat a booking transfer on the basis of a missing match.

The HTTP and rendered fixtures use synthetic external responses. A genuine connected automatic payout, missed-event recovery drill and bank confirmation remain outstanding. See [Stripe balance transaction filtering](https://docs.stripe.com/api/balance_transactions/list) and [transfer fields](https://docs.stripe.com/api/transfers/object).
