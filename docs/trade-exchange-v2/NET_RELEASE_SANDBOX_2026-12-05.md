# Supplier net transfer and retry verification

On 5 December the opt-in network case in marketplace-offerings.integration.spec.ts passed against Stripe's sandbox and a disposable local PostgreSQL database. Pulse Cars Limited was represented by a synthetic fixture using a GB test destination. No live supplier was enrolled or paid.

| Item | GBP |
| --- | ---: |
| Hosted Checkout card payment | 50.00 |
| CarMazium commission (9%) | 4.50 |
| Supplier share before processing | 45.50 |
| Observed test charge processing fee | 1.45 |
| Transfer to connected balance | 44.05 |
| Remaining allocation after retry | 0.00 |

The browser return was unavailable. The booking service recovered payment from Stripe. After Stripe created the source-linked transfer the test deliberately discarded the response. Retrying recovered the same transfer. The test counted one create and checked the resulting allocation and private preview.

* Job `2b902a4c-b48a-4aa1-a9be-f35b098d34d2`
* Charge `ch_3UjRCf2ffgrHICc51qWenbex`
* Transfer `tr_3UjRCf2ffgrHICc51sQlLB0C`

Do not replay the payment to check its status. Reconcile these identifiers in test mode. The network case requires explicit opt-in and a fresh private journal. Keep credentials and Checkout links out of evidence.

## Scope and outstanding checks

Only marked, customer-confirmed local test releases qualify. The path checks policy acceptance, database identity, test mode, supplier readiness, payment evidence and transfer identity. Ambiguous transfers, refunds or disputes stop release. The retry uses a stable claim and checks existing transfers before creating. After the network run we also required the database claim to remain held before creation and finalisation and checked test balance earlier. Local regression covers the revised path.

The test invokes application services with synthetic approval, route and completion evidence. It does not verify signed-in clients, webhook delivery, notifications, a bank payout or live prices. Existing gross supplier fields remain pre-processing amounts. Reconcile web, native and statement displays to net evidence before release. Verify supplier eligibility, insurance, operating base, live processing and Connect fees, payout charges, refund and dispute execution, automatic release, invoice delivery and store acceptance separately. Keep unresolved won-dispute fees in review.

Production activation stays blocked. This partial result does not close a weighted acceptance criterion.
