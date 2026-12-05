# Proportional service charge refunds and acceptance audit

5 December 2026 · Trade Exchange · draft #1061

The owner confirmed that the 3% customer charge is refundable. For a partial refund, return the same proportion of the original rounded charge. Work in integer pennies and subtract earlier cumulative credits. Return the entire remaining charge on the last refund. Recalculate the 9% commission on the remaining service price. Never reduce the customer refund for processor costs.

## Observed Stripe sandbox exercise

A synthetic Pulse Cars Limited journey used hosted card Checkout, the application line-item builder and refund calculator, and direct Stripe sandbox calls. The transferred amount went to a test connected balance. There was no bank payout or real customer.

| Movement | Customer | Customer charge included | Commission credited | Supplier transfer reversed |
|---|---:|---:|---:|---:|
| First refund | £41.20 | £1.20 | £3.60 | £36.40 |
| Final refund | £61.80 | £1.80 | £5.40 | £54.60 |
| Total | £103.00 | £3.00 | £9.00 | £91.00 |

Both refunds succeeded. Both refund balance movements were available. Stripe showed no processing credit against the original £2.78 test fee. The platform position before separate recovery or other costs was therefore minus £2.78. The outstanding supplier principal was zero. No automatic collection occurred. A later fee credit must reduce any recovery. This test does not confirm live rates.

The read-only verifier in scripts/qa/tradexchange-proportional-sandbox.mjs pins the test platform, charge, destination and transfer. Its exercise function takes a privately supplied sandbox key and the original local journal path. It verifies both line items and reconciles complete refund and reversal lists using the backend calculation. Never recreate this transaction to inspect it.

## Consent and limits

In the guarded local sandbox the owner must accept the new version separately. An earlier receipt does not qualify. PostgreSQL checks cover rejection of stale terms, repeat acceptance, private quotation binding and preservation of the earlier receipt. Only synthetic test consent was recorded. Web and native estimates explain proportional refunds.

With TRADEXCHANGE_CUSTOMER_CHARGE_BOOKING_TEST explicitly enabled alongside the local test database, sandbox, consent and preview gates, a synthetic £50 service was reserved and booked for £51.50. The test rejected £50 as the accepted total, verified the £45.50 supplier share and £4.50 commission, and recovered the same booking on repeat submission. Checkout remained blocked even after flag rollback, with zero payment records. Both clients display the stored breakdown. The native panel rejects a mismatched split.

## Application checkout follow-up

Migration 20261205235000 extends the original binding trigger and constraint to the test-only customer policy. It verifies the quotation, both price components, commission, supplier share, exact consent text digest and booking identities. It preserves historical rows and prevents changes to the bound payment split. No production database was changed.

An additional explicit TRADEXCHANGE_CUSTOMER_CHARGE_CHECKOUT_TEST setting allows application-service Checkout in the isolated test configuration. It remains unavailable in the regular customer interface. The separate opt-in network test used fresh synthetic consent, an address estimate, capacity reservation, booking, two Stripe line items, hosted card payment, paid-session recovery and persisted original fee evidence. Stripe charged £51.50 in test mode and reported £1.49 processing. The test issued a direct full Stripe refund of £51.50 and verified success. It created no supplier transfer. The owned disposable database was removed.

This was a different payment from the £103 transfer and proportional refund exercise. Do not combine them into a claim of end-to-end settlement. Synthetic approval, route and authorisation fixtures do not establish signed-in acceptance. The previous allocation algorithm cannot release or refund the new policy. Webhook replay, authenticated administrator refunds, transfers, statements, credit notes, recovery controls and signed-client continuity still require integration and acceptance. Keep live payments and new production bookings disabled. Preserve older agreements.

## Why 63.21% remains unchanged

The original weighted register credits 33 of 48 criteria. Calculate each area's weight times its accepted fraction before rounding. The outstanding 15 criteria account for 36.79 points.

| Area | Open items | Remaining points | Outstanding evidence |
|---|---:|---:|---|
| #1047 | 2 | 2.00 | Complete role audit and comparable navigation counts |
| #1049 | 2 | 3.33 | Operating-base geography and routing rights, quotas and cost |
| #1050 | 1 | 3.00 | Universal comparison through real eligible pricing and client handoff |
| #1052 | 3 | 4.29 | Address repricing, code and evidence continuity, cancellations and disputes |
| #1053 | 2 | 15.00 | Actual Connect arrangement and pricing, complete money lifecycle |
| #1054 | 1 | 2.50 | Auction, retail and standalone handoffs across clients |
| #1055 | 4 | 6.67 | Integrated failure cases, signed journeys, accessibility/performance/SEO and monitored cutover |

#1048 and #1051 have full component credit. Historical component credit does not certify the new pricing model for launch. Do not add overlapping test counts or award partial points for this exercise.
