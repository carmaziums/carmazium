# Supplier balances after refunds and chargebacks

On 5 December the director confirmed that CarMazium reverses its commission on the unrecovered part of a finally lost chargeback, as for a refund. The supplier bears the lost principal and applicable retained costs. Earlier receipts remain intact. New web and native acceptance requires v3. Existing bound v2 original fee evidence can still be reconciled, but v2 cannot authorise a v3 calculation.

The administrator job page now offers **Check supplier balance**. The private, rate-limited GET reads the current payment, original verified fee, refunds, disputes and job transfers. It checks the local snapshot again after Stripe reads. This is an on-demand estimate of the difference after verified Stripe movements. External collections, later changes and bank payout delivery require separate reconciliation. No money moves and no invoice is issued.

For a £100 booking with a £1.70 processing fee and a £15 dispute fee, a full loss reverses the £9 commission. Before any transfers the supplier position is minus £16.70. If £89.30 was already transferred and nothing recovered, the difference is minus £106. If the full transfer was reversed, only £16.70 remains. These example fees are synthetic.

Open disputes, missing or inconsistent movements, overlapping refund and chargeback principal, incomplete lists, mismatched transfer destinations and unclassified fees require review. Won cases with retained dispute fees also require review. Rechecking recomputes the position from evidence without accumulating duplicate deductions. Lists beyond one complete page require manual review. Separate Stripe reads are not an atomic snapshot.

Local verification passed 83 focused backend checks including isolated PostgreSQL, 25 rendered administrator tests, 12 web/native consent checks, website and backend TypeScript, 140 reviewed knowledge fingerprints and the 96-table restore rehearsal. Stripe responses were simulated. No live or sandbox transaction was initiated.

Outstanding work includes durable recovery records, actual settlement and invoice execution, account pricing and provider readiness, monitored alerts, full signed-in journeys and cutover. The existing weighted score remains 63.21%. Production activation remains off.
