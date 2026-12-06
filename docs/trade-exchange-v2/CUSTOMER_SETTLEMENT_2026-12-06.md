# Customer charge and supplier settlement, 6 December 2026

The isolated checkout exercise now follows a paid booking through completion evidence, the customer completion code, confirmation, Stripe transfer and a private supplier statement. The extra TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST switch defaults off and requires the existing local test database, sandbox configuration, current owner agreement and test payment binding. It permits only a clean customer-confirmed release. Historical agreements keep their own calculation. Automated release, administrative settlement and production activation remain blocked for this policy.

## What happened in Stripe test mode

The first £51.50 booking recorded £1.49 in simulated processing. Stripe rejected the transfer for insufficient available funds. A source-linked transfer can still fail. After checking that no transfer existed, we added a separate £10 synthetic balance fixture and retried the original claim with its original key. Stripe again declined. We verified zero transfers, refunded the full booking and archived the isolated attempt for diagnosis. A failed response must never trigger a fresh transfer key.

A separate immediate-settlement test booking charged £50 plus £1.50. The commission was £4.50. Stripe recorded £1.82 in simulated processing, 32p more than the customer charge. The supplier still received £45.50 in its test Stripe balance. We deliberately discarded the successful transfer response. Confirmation recovered the existing transfer, with one create call and one matching transfer. The supplier statement showed zero remaining. A direct test reversal returned £45.50 and the statement switched to review. The full £51.50 refund succeeded. We also refunded the separate £10 fixture and rechecked both booking refunds and the reversal. No real money or bank payout was involved.

The exercise used application services with synthetic identities and completion evidence, hosted Checkout and real sandbox API responses. Reversal and refund cleanup used Stripe directly. It does not certify application-driven adjustment recovery, signed clients, webhooks, payouts or final bank settlement. For a repeated exercise use a fresh isolated database and journal, and check available test funds first. After an interruption inspect the existing journal and Stripe history before retrying.

## Final disputes after transfer

The private test statement now checks one final dispute against both the stored bank status and complete Stripe movements. Full loss removes the supplier service share, credits all commission and includes the retained dispute fee once. The platform bears the lost customer charge. A fully restored win preserves supplier earnings. A retained fee on a win, partial or open loss, refund overlap, reversal, prior recovery or inconsistent evidence withholds the figure for review.

For a £50 service already transferred at £45.50, a complete loss with a £15 retained dispute fee shows £4.50 commission credited and a £60.50 supplier shortfall for review. No automatic debit, invoice, collection or release follows. PostgreSQL tests used synthetic dispute responses. Actual Stripe dispute delivery, adjustments and bank reconciliation remain open.

## Remaining evidence

The live Mazium account returned empty complete lists for connected accounts, charges, balance transactions, transfers and payouts on 6 December. Neither test fee establishes live pricing. Supplier payment, Connect, payout and dispute costs still need account-specific evidence. The 3% charge is not guaranteed to cover costs.

Keep live bookings and payments off. Reconcile retained costs, partial refunds, disputes, commission credits and reversals against the new agreement before release. Continue signed role and device journeys, supplier eligibility, routing, comparison and release checks in the [acceptance register](PROPORTIONAL_REFUNDS_2026-12-05.md). This is partial evidence for #1053. The verified register remains 33 of 48 criteria, weighted 63.21%.
