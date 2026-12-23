# Connected supplier sandbox payout ledger - 23 December 2026 UK

Payments #1053 / monetary #1052, 1 planned verification point, no formal criterion acceptance. Source 24a5a10cf221646acee4c825b21c85359dc0a4e4, branch work/tradexchange-payments. Director independently integrated the preceding patch as e91e9f6ecf39781719a5dcda583eb2d2948633c5 (PR comment 8010641501); feature remains 659bd769f6e99d20a49516fd96054efd24647fae. Reviewed original issue checklists, PR handovers, current master register, 19 Dec work brief and 22 Dec integration checkpoints. Score 34/48, 64.88% remains Director authority.

New evidence: authorized Mazium sandbox analytical dataset, livemode=false, refreshed 23 Dec 21:00 UTC. Three completed read-only SQL queries, complete inline results with no next page. Unlike earlier platform payout reconciliation, the connected-account table shows a single provider account suffix kXaDdHT0. No customer, bank or credential details collected. Amounts in GBP pence.

| Category | Rows | Gross | Fee | Net |
|---|---:|---:|---:|---:|
| Charge | 21 | 151899 | 0 | 151899 |
| Refund | 10 | -51535 | 0 | -51535 |
| Payout | 3 | -100364 | 0 | -100364 |

All 34 rows satisfy gross - fee = net (zero arithmetic exceptions). Exact automatic_transfer_id grouping, suffixes only:

| Batch | Charge rows / pence | Refund rows / pence | Payout rows / pence | Net |
|---|---|---|---|---:|
| DsVuF0tX | 4 / 26885 | 3 / -13650 | 2 / -13235 | 0 |
| sNjRolk6 | 14 / 107149 | 2 / -20020 | 1 / -87129 | 0 |
| Unassigned | 3 / 17865 | 5 / -17865 | 0 / 0 | 0 |

Eight independent arithmetic assertions passed (34-row count, eight grouped gross-fee-net identities, three group sums and three category totals). Two automatic grouping identifiers, three payout-category entries, not three independently verified bank receipts. 100364p total sandbox payout debits; no connected ledger fee appears on these rows. This is provider-side simulated payout ledger evidence, not live receipts, payout status or signed event delivery. It does not exclude fees billed separately to platform. Query run IDs: qrun_test_61VzMNRiu5Wy70B9d16SkreXAcE9HlIZql9ku0P2mQ8u (category and arithmetic), qrun_test_61VzMO3iHFFcYQcgU16SkreXAcE9HlIZql9ku0P2m3uy (batch membership). SQL groups connected_account_balance_transactions by account, currency, reporting_category and, for batch query, automatic_transfer_id; aggregates amount, fee, net and row count. Analytical data may lag API.

Separate platform fee-detail join (balance_transactions LEFT JOIN balance_transaction_fee_details on balance transaction ID; categories fee, dispute, dispute_reversal), run qrun_test_61VzMNl3b3oDIbC1M16SkreXAcE9HlIZql9ku0P2m3ZI, returned eight rows. Four 2000p received fees have dispute source and matching fee-detail amount; two 2000p countered fee debits dated 4 and 5 Dec explicitly have null source and no fee-detail row. Two principal reinstatements; no new attribution. Do not collect unattributed fees. Standard published Stripe UK pricing and FAQ https://stripe.com/gb/pricing and https://support.stripe.com/questions/dispute-fees-faq?locale=en-GB checked; no acquiring fee pass-through authorization inferred. Existing official mail records show Stripe support requires portal-origin requests (prior pricing email was not delivered to support); no new pricing negotiation or duplicate support email sent. Need approved portal channel for exact fee recovery question.

Owner confirmed 24 Dec that platform is not VAT registered; both named Stripe accounts accessible, standard pricing. Existing versioned customer-charge-v3 terms explicitly preserve supplier VAT and historical obligations; no change to documents or allocations. CarMazium platform VAT status is resolved, no further owner confirmation. No actual live ledger evidence, no new live read or transactions. Signed sandbox connected payout and post-transfer dispute delivery still require an approved isolated forwarding route; previous Windows CLI application-control restriction remains, no bypass. Director may use the new connected ledger evidence for item 2 but no whole criterion proposed. Next: source-bound connected payout status and exact membership report/API evidence, approved isolated Stripe-origin signature path, contractual recovery review. No application code edits or new Jest run, production change, payment, transfer, refund, chargeback or spend; no master-register modification.
