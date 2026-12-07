# Trade Exchange account review, 7 December 2026

The director confirms there is no bespoke pricing agreement. Use public UK rates for planning until the applicable pricing model is confirmed. No rates were installed in settlement code.

## Live evidence

The authenticated Dashboard and Stripe API referred to the same GB platform. Charges and payouts were enabled, with GBP as default currency. The platform schedule was weekly on Monday with a three-day delay setting. This says nothing about supplier bank availability. The account entity classification needs reconciliation with the intended limited company before launch. Keep identity details outside the repository.

Each live list returned zero entries and no further page for connected accounts, charges, balance transactions, transfers and payouts. There was no invoice history. Plans displayed optional product prices but no account-specific Payments or Connect schedule. The November fee view supplied no usable record. The only visible pricing case was closed after support indicated a referral. No written offer was visible. Requested discounts are excluded from estimates.

## Integration decision

The setup questionnaire describes direct seller charges, seller-paid fees, a full dashboard and Stripe handling negative balances. It provides recommendations. It does not establish the properties of a future connected account.

The current application creates GB Express accounts in backend/src/users/users.service.ts. It collects on the platform and later makes source-linked transfers in backend/src/services/services.service.ts. Preserve this design pending confirmation because release after dispute resolution depends on controlling the transfer. Do not silently switch to direct charges. Confirm the legal entity, applicable controller responsibilities, fee payer, schedule and permitted funds flow before live onboarding.

## Illustrative GBP contribution

Assume one standard UK card charge, one supplier bank payout and one active supplier with no other activity that month. Use the platform-managed pricing scenario only. Estimate card cost at 1.5% plus 20p on the full payment, payout cost at 0.25% plus 10p on the supplier amount and monthly cost at GBP 2. Round each estimate to the nearest penny, halves up. Billing aggregation may differ.

| Service | Customer pays | Supplier | Card | Payout | Monthly | Platform contribution |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50.00 | 51.50 | 45.50 | 0.97 | 0.21 | 2.00 | 2.82 |
| 100.00 | 103.00 | 91.00 | 1.75 | 0.33 | 2.00 | 7.92 |
| 200.00 | 206.00 | 182.00 | 3.29 | 0.56 | 2.00 | 18.15 |

The 3% charge alone falls short by GBP 1.08 in the single GBP 100 example. With ten identical bookings for the same active supplier and separate payouts, allocating the monthly cost equally gives approximately GBP 9.72 contribution per booking. Count the monthly charge only once per active supplier and month. Do not apply these Connect costs to the Stripe-managed model automatically.

These figures precede tax, other products, FX, disputes, refunds, operating expenses and uncollected supplier liabilities. Under the new agreement ordinary processing is a platform expense. Recover verified retained refund processing once after credits. Preserve historical terms. Do not charge suppliers these illustrative costs.

Sources are [UK Payments](https://stripe.com/gb/pricing), [UK Connect](https://stripe.com/gb/connect/pricing), [separate charges and transfers](https://docs.stripe.com/connect/separate-charges-and-transfers) and the [earlier review](STRIPE_FEE_REVIEW_2026-12-05.md).

The account inspection is complete. Effective fee verification under #1053 remains open. Reconcile the intended model with Stripe and actual fee evidence when available. Keep live marketplace booking and payments disabled. No settings, terms or funds changed.

## Admin planning tool

In the development branch, open Trade Exchange services in the administration dashboard and expand Estimate CarMazium earnings and Stripe costs. The inputs stay in the browser component and reset on reload. Edit the public assumptions to compare offers. Changes never update agreements, bookings or Stripe.

Each scenario represents one supplier in one month with identical bookings. Enter the cumulative service refund per booking, excluding the proportional customer charge. A processing credit reduces the original card cost. Before payout, deduct the retained fee once up to the remaining supplier balance. After bank payout, preserve the original payout cost and show the overpaid supplier share plus retained fee as recoverable. Only enter cleared separate recoveries, once per booking. Uncollected amounts remain excluded from contribution.

Example using the default GBP 100 service and a GBP 40 service refund after bank payout. The customer receives GBP 41.20. The original supplier payout was GBP 91. The revised supplier share is GBP 54.60 before the retained GBP 1.75. The amount to recover is GBP 38.15. For a single booking the platform position moves from minus GBP 33.28 to plus GBP 4.87 only if all of that recovery clears. The tool cannot collect or authorise a payment.
