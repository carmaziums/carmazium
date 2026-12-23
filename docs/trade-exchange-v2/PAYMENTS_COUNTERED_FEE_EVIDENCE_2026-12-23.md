# TradeXchange — countered dispute fee evidence, 23 December 2026

Payment specialist checkpoint for #1053 and #1052. Source f249a56fed9f1bc0bbfe28b7e85f53c06048dc8a, work/tradexchange-payments; Director candidate 3bb459d7b5b53b3d223c82ace3d54e40d7c42b18. PR #1061 remains at 659bd769f6e99d20a49516fd96054efd24647fae. Read original #1052/#1053 checklists, 23 Dec 11:00 master register, 19 Dec brief, Director dashboard/integration checkpoint and current handoffs 7993490305/7994683474. One planned verification point; no formal credit. This is evidence only, not a policy change or a patch to shared accounting interfaces.

## Actual authorized sandbox verification

Read-only Stripe OAuth, explicitly livemode=false. Three complete lists (limit 100, all has_more=false): 4 disputes, 93 balance transactions, 21 transfers. A deterministic independent check of the retrieved data confirmed all disputes are GBP sandbox objects and all six embedded balance movements exactly match the corresponding ledger row by ID, dispute source, amount, fee and net. The four disputes involve distinct charges; all have one manual evidence submission, evidence_details.has_evidence=true and card payment method. Two won, two lost. The current API returns has_evidence nested in evidence_details, so do not assume the old sample's top-level property is present.

| Dispute suffix | Outcome | Principal (pence) | Embedded received fee (pence) | Countered fee eligibility estimate |
| --- | --- | ---: | ---: | --- |
| 9PVumYGj | won | 10000 | 2000 | net zero on win |
| YCOSmIF2 | lost | 10000 | 2000 | candidate |
| lf42Phn2 | lost | 100 | 2000 | candidate |
| lwaFTlRC | won | 100 | 2000 | net zero on win |

Lost principal 10100p, restored principal 10100p, received fees 8000p. Separate ledger rows R1a5yOrC and paFcXhCY each debit 2000p, reporting category fee, source=null. The total 4000p separately posted net countered cost equals the two lost/manual/card first-dispute candidates multiplied by the published 2000p rate. The calculation is aggregate corroboration, not source attribution, not proof of actual live fee rates, and not supplier recovery authority. There are zero source-linked supplier transfers for these disputed charges among the complete 21-transfer list. Therefore these records cannot establish post-transfer supplier dispute recovery, and neither separate ledger row can be assigned to either booking from this evidence.

## Official method and required gate

Stripe's current guidance, checked 23 Dec:
- https://support.stripe.com/questions/calculate-dispute-countered-fees?locale=en-GB explains that countered fees are outside the Dispute API balance_transactions field; Dashboard Payment Breakdown shows the fee; closed-event eligibility and sticker-price multiplication estimate aggregate costs, with reinstatement events relevant to returned fees.
- https://support.stripe.com/questions/dispute-fees-faq?locale=en-GB distinguishes received and countered fees; a successful counter returns the countered fee.
- https://stripe.com/gb/connect/pricing distinguishes platform-paid vs Stripe-managed pricing.
- https://stripe.com/legal/connect-account section 4.2 and https://stripe.com/legal/ssa-service-terms require disclosure and applicable authority, not blanket dispute-cost recovery permission.

Separate exact source-bound received fee, lost/restored principal, aggregate processor cost and eligibility estimate. Do not assign a fee by matching amount/date, deduct an estimate from supplier balance, or treat a status change as a cleared recovery. Dashboard per-dispute Payment Breakdown or another authoritative source-bound fee/credit record is the next read-only attribution check. Any eventual recovery also needs contractual authority, exact accepted provider agreement, independent review and idempotent receipt evidence; no activation here. The current customer-charge v3 and historic ordinary-processing policies remain unchanged. Owner standard pricing/no bespoke contract decision stands. No new live ledger read in this checkpoint; preceding authorized live audit returned no transactions, so no actual live fee or bank receipt can be claimed.

Director: integrate prior seven scoped code/test differences before changing review contract; this new standalone evidence note does not overlap those files. Preserve review-only unallocated processor cost and distinguish it from principal reversal. Signed sandbox post-transfer dispute journey remains outstanding; coordinate exclusive synthetic fixture and integrated candidate before any external test writes. No new application test run, code change, payment, refund, dispute, transfer, account setting, production operation or spend. Original accepted 34/48, 64.88095238%; #1053 0/2, #1052 4/7. Director alone updates master register and formal score.
