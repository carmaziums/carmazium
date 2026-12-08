# Supplier payment and payout exercise, 5 December 2026

[Read-only replay results](evidence/supplier-sandbox-2026-12-05.json)

The director authorised a synthetic supplier scenario. The test used the existing GB Express sandbox destination as a stand-in, with a scenario label on test transactions. The real business profile, insurance, connected account and operating base were unchanged. No live funds moved. All amounts below are sandbox observations. They cannot establish contractual prices.

| Scenario | Observed result |
| --- | --- |
| Hosted card Checkout | £100 paid. The application verified original fee evidence of £3.35. The 9% calculation left £87.65, transferred once. |
| Partial then full refund | £40 and £60 refunds succeeded. The test operator separately reversed £36.40 and £51.25 of the transfer. Replays returned the same objects. Stripe marked both refund balance movements pending until 12 December. The application withheld recovery. If no fee credit follows, expected retained processing cost is £3.35. |
| Decline | Card declined and another payment method required. |
| Lost dispute, separate £100 charge | The application reversed £9 commission. The entire principal was lost. No transfer had been sent. Original processing £3.35 and the £20 dispute fee produced a provisional negative £23.35 supplier position. |
| Won dispute, separate £100 charge | Principal returned. Stripe retained £20 at inspection. Keep the allocation under review pending a decision and any later credit. |
| Standard supplier payout | A separate £100 test charge showed £2.70 processing. The first transfer failed for insufficient available platform funds. After confirming no transfer existed, the operator added a separate £210 synthetic liquidity fixture and retried. The source-linked £88.30 transfer and standard payout each succeeded once across retries. The payout reached paid. The supplier receipt and payout balance entries each showed zero fees. Separate Connect billing is unverified. |

The sandbox returned du-prefixed dispute IDs. The review now accepts those and the existing dp prefix, with charge, intent, mode, amount and movement-source checks. Refund and dispute movements still pending have a separate administrator message. The lost and won cases were replayed against actual Stripe records after this correction.

These were controlled Stripe calls and application calculation checks. They did not exercise a complete authenticated production booking, automated reversal, invoicing, supplier collection or real bank delivery. The liquidity fixture is excluded from service revenue. No real supplier debt was created. Production remains disabled.

For a later check, run `node scripts/qa/tradexchange-recheck-sandbox.mjs` with TRADE_STRIPE_TEST_KEY supplied privately to that process. The script reads only the pinned sandbox fixtures, verifies mode and emits a limited JSON report. Preserve this dated baseline. Recheck the two refunds, retained fees, later credits and payout status. Never substitute a live key or recreate the transactions.
