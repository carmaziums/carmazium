# Sandbox dispute event-to-ledger reconciliation — 23 December 2026

Scope: #1053 and monetary aspects of #1052. Source specialist 13ba606cb0fa9dcd44e1b8714a734d073d932fd9; Director candidate 6fb69cc7ae26bb5abe47661c82ea2040cd8bb9ee. Both remote refs checked; specialist clean. Candidate contains seven integrated payment paths; no change to runtime code or shared contracts. Prior 149 PostgreSQL cases were not rerun.

Authorized sandbox GET /v1/events filtered separately by charge.dispute.closed, charge.dispute.funds_withdrawn and charge.dispute.funds_reinstated (limit 100 per list), plus GET /v1/balance_transactions (limit 100). All four responses had has_more=false. Deterministic assertions executed against actual returned objects: unique event IDs, event and object livemode=false, exactly one withdrawal per closed dispute, same amount and chronology, exactly one reinstatement on each win and none on losses, and exact source ID, amount, fee, net and GBP currency equality for each closed-event movement and its ledger row. All passed. No customer identities or full object IDs retained.

| Evidence | Result |
| --- | --- |
| Closed / withdrawn / reinstated events | 4 / 4 / 2 |
| Distinct events | 10 |
| Source-bound ledger movements matched | 6 of 6 |
| Complete ledger rows returned | 93 |
| Finally lost principal | 10,100p |
| Restored principal | 10,100p |
| Source-bound received fees | 8,000p |
| Separately posted unlinked countered fees | 4,000p |

No later reinstatement for either lost dispute was returned within the available event window. This independently establishes source-bound event chronology and principal/fee separation, not Stripe-origin HTTP delivery/signature verification or post-transfer dispute acceptance. Stripe event retrieval has a 30-day retention window: https://docs.stripe.com/api/events. Countered fees are absent from Dispute.balance_transactions: https://support.stripe.com/questions/calculate-dispute-countered-fees. Official UK pricing and Connect standard pricing rechecked; no new tariff inference. Existing report cannot attribute the unlinked 4,000p to individual disputes. Stripe Fees Report or Payment Breakdown is the next authoritative read-only source; the connector search did not expose the Reports API operations. See https://support.stripe.com/questions/exporting-fees-paid.

Live platform read repeated separately: GB account with charges and payouts enabled, controller.type=account; connected accounts, charges, balance transactions and payouts each empty with has_more=false. No live supplier fee payer or actual fee/bank receipt established by that context. Owner confirms standard pricing, no bespoke agreement. No live or sandbox mutation.

Integrated source inspection: service-payment-fee-accounting.ts customerSettlementReview around lines 601–639 computes source-bound bank.disputeFees into net supplier share and returns recovery review ID; recordSupplierReceipt around 260–331 records only a cleared external receipt, not collection or a transfer. Current customer-charge path explicitly requires sandbox database, testMode and active administrator. Do not treat this calculation as permission to collect processor fees. Preserve principal/commission accounting, existing historical records, and sandbox guards. For coordinated follow-up distinguish verified principal, source-bound fee evidence, unallocated countered cost and recoverability authorization; no fee recovery authority based on a rate estimate or source-less row. Legacy fee review remains a separate historical policy, not an authorization to change it.

Next: obtain authoritative per-payment breakdown without shared-browser/resource contention, establish permitted fee recovery under applicable Stripe Payments Connect terms and then coordinate exclusive signed sandbox post-transfer dispute/refund/payout fixture. VAT classification remains open. Prior register and issue criteria reviewed; no full criterion proposed, no score change, no production changes, no payment actions or spend.
