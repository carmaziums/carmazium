# Customer charge and supplier settlement, 6 December 2026

The isolated checkout exercise now follows a paid booking through completion evidence, the customer completion code, confirmation, Stripe transfer and a private supplier statement. The extra TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST switch defaults off and requires the existing local test database, sandbox configuration, current owner agreement and test payment binding. It permits only a clean customer-confirmed release. Historical agreements keep their own calculation. Automated release, administrative settlement and production activation remain blocked for this policy.

## What happened in Stripe test mode

The first £51.50 booking recorded £1.49 in simulated processing. Stripe rejected the transfer for insufficient available funds. A source-linked transfer can still fail. After checking that no transfer existed, we added a separate £10 synthetic balance fixture and retried the original claim with its original key. Stripe again declined. We verified zero transfers, refunded the full booking and archived the isolated attempt for diagnosis. A failed response must never trigger a fresh transfer key.

A separate immediate-settlement test booking charged £50 plus £1.50. The commission was £4.50. Stripe recorded £1.82 in simulated processing, 32p more than the customer charge. The supplier still received £45.50 in its test Stripe balance. We deliberately discarded the successful transfer response. Confirmation recovered the existing transfer, with one create call and one matching transfer. The supplier statement showed zero remaining. A direct test reversal returned £45.50 and the statement switched to review. The full £51.50 refund succeeded. We also refunded the separate £10 fixture and rechecked both booking refunds and the reversal. No real money or bank payout was involved.

The exercise used application services with synthetic identities and completion evidence, hosted Checkout and real sandbox API responses. Reversal and refund cleanup used Stripe directly. It does not certify application-driven adjustment recovery, signed clients, webhooks, payouts or final bank settlement. For a repeated exercise use a fresh isolated database and journal, and check available test funds first. After an interruption inspect the existing journal and Stripe history before retrying.

## Final disputes after transfer

The private test statement now checks one final dispute against both the stored bank status and complete Stripe movements. Full loss removes the supplier service share, credits all commission and includes the retained dispute fee once. The platform bears the lost customer charge. A fully restored win preserves supplier earnings. Partial or open loss, refund overlap, unverified reversal, prior recovery or inconsistent evidence withholds the figure for review.

The won-dispute rule applies to customer-service-charge-v2 and v3. New sandbox quotations require fresh v3 acceptance. On a final win with all principal restored, the supplier keeps service earnings and bears the verified dispute fee after credits. The private statement shows any shortfall for review. It cannot collect that amount. A GBP 15 fee with a GBP 6 credit therefore leaves GBP 9 for review. A pending credit blocks the calculation. The webhook and hourly reconciliation can record one existing verified transfer reversal against that fee. A GBP 9 reversal clears the example shortfall. If a later fee credit makes that recovery excessive, the statement returns to review. No reversal is initiated. The administrator also sees the net Stripe movements for the booking. This includes the outstanding supplier shortfall as a reduction to the platform share and must match the original payment less lost principal, processing, retained dispute fees and the net supplier transfer. It excludes other costs and external receipts.

Existing v1 quotations keep their original terms and continue to require review for retained fees on wins. The new database migration recognises all three exact document hashes separately. It does not change existing acceptances, the price split or the approval reference for an unfinished refund. The updated migration still needs rehearsal before release.

For a £50 service already transferred at £45.50, a complete loss with a £15 retained dispute fee shows £4.50 commission credited and a £60.50 supplier shortfall for review. No automatic debit, invoice, collection or release follows. PostgreSQL tests used synthetic dispute responses. Actual Stripe dispute delivery, adjustments and bank reconciliation remain open.

## External receipts after a final dispute

In the isolated sandbox, an administrator can record a synthetic cleared bank receipt against the verified shortfall. Check the current balance first. Use one unique reference per receipt. Stripe reversals already appear in the balance and must never be entered as bank receipts.

The server reads current Stripe evidence and checks the reviewed payment and receipt history again under the booking and payment locks. It rejects a stale balance, a reused reference with different details and any amount above the remaining shortfall. A matching retry returns the existing record. Corrections append an offsetting record even if dispute evidence is temporarily unavailable. Keep the original entry for audit.

Only administrators see individual references and recording identities. The supplier sees the net amount and revised balance. If later credits create excess recovery, review the difference before any further action. These entries cannot collect money, return money or confirm bank settlement.

## Retained costs on completed refunds

On a verified full sandbox refund or a v3 partial refund, the administrator sees the original processing cost, any verified processor credit and the amount left for review. The same receipt controls apply. For example, a GBP 2.78 cost less a GBP 0.58 credit leaves GBP 2.20. A GBP 1.20 external receipt reduces the remaining figure to GBP 1.00. If a later credit exceeds that amount the excess recovery needs review.

The supplier sees net figures only. The customer refund is unchanged. A recorded receipt cannot authorise collection. Under v3 the supplier covers the whole retained processing cost once per payment, even on a partial refund. For example, refunding 40% with GBP 2 retained leaves GBP 2 for supplier review. If the supplier has already returned GBP 2, the remaining amount is zero. Later processor credits can create excess recovery. Earlier partial refunds keep individual review under the accepted terms. See the limited bank dispute review below.

## Recorded reversals after a full dispute loss, 6 December

The private sandbox statement now credits a single recorded transfer reversal after a verified full loss. The original transfer stays visible. A separate positive row reduces the shortfall for review. This changes no payment, recovery, collection, release or payout instruction.

| Synthetic GBP example | Shortfall for review |
|---|---:|
| 45.50 already transferred, full loss, 15 retained dispute fee | 60.50 |
| Same loss with 20 returned | 40.50 |
| Same loss with all 45.50 returned | 15.00 |

The platform credits the original 4.50 commission on the 50 service and bears the lost 1.50 customer charge. The retained dispute fee appears once. No ordinary processing deduction is added.

The recorded reversal ID must match the only entry in the complete reversal list on the bound transfer. Its balance transaction must be available in GBP, reference that transfer, match the reversal amount and have no fees. Pending, mismatched, multiple or unrecorded credits stay under review. So do refunds, prior recoveries, partial losses and a changed local record during the Stripe read. The original restrictions on release and wins with retained fees remain.

The PostgreSQL regression failed before the change. After the fix 156 integration tests passed and 16 were skipped. All 25 focused unit tests and the backend type check passed. The isolated suite used synthetic Stripe responses and a fresh local database with the test database name guard adapted to that copy. A separate read-only check used the earlier sandbox reversal. Stripe linked its balance transaction to the transfer and classified it as transfer_refund / transfer_reversal. The credit check matched 4550 pence using the real reversal and balance record with a simulated dispute context. That earlier booking was refunded. It does not establish a real disputed booking or bank payout.

At that earlier checkpoint, reversal recording was manual. End-to-end webhook delivery, recovery recording, overlapping adjustments, payout reconciliation and live fee evidence remain open. No change to the weighted acceptance score.

## Sandbox reversal recording and administrator breakdown

The sandbox now checks for one matching transfer reversal after either a transfer reversal event or a final dispute event. The webhook supplies a lookup reference. Stripe's current records must independently establish the transfer, full loss and available credit. After the network reads, the handler locks the job and payment in order, rechecks the snapshot and fills an empty reversal reference only. An existing reference is never replaced. The existing administrator review alert remains.

A local test account can receive its final event before the credit becomes available. An hourly scan at minute 31 revisits up to ten eligible records in ID order and wraps. Overlapping scans on one process are suppressed. No live scan, transfer, debit or automatic collection is enabled. Multiple reversals, partial dispute losses, conflicting records and overlapping refunds still require review.

In the administrator job payment panel, Check supplier balance separates supplier movements from platform commission, customer charge and processing cost. For eligible bookings with no prior refund or bank dispute, enter the service amount excluding the customer charge or choose the full amount. The server rereads the payment and calculates the proportional charge refund, commission credit, revised supplier share and any excess already transferred. The calculation cannot issue a refund. Existing case notes and evidence remain available. Legacy settlement controls cannot apply the older allocation to the new agreement.

The supplier statement on web and native explains that returned transfers are already included. The platform cost breakdown stays in the administrator response.

Development status on 6 December 2026. The director requested implementation before the wider test pass. Signed webhook, replay, delayed credit and administrator calculation cases are in the integration suite for that pass. Use the connected laptop and its Android emulator for Android verification. Do not count the earlier manual reversal fixture as evidence for the new automatic recording path.

The next section adds the first post-transfer refund path. Live bookings and payments remain disabled.

## Confirmed sandbox refund after supplier transfer

This implementation is disabled by default and has not completed the end-to-end test pass. No sandbox or production payment was initiated during implementation.

The administrator can calculate a first refund for a verified customer-charge payment. Execution additionally requires an internally disputed job with a completed supplier transfer or held payment, no bank dispute or prior adjustment, all existing isolated checkout and release checks, and TRADEXCHANGE_CUSTOMER_CHARGE_REFUND_TEST=true. The administrator must explicitly confirm the displayed figures. This flag has not been enabled.

The server binds the calculation to the original payment, destination, transfer and service refund amount. It records one operation under job and payment locks before Stripe writes. Each write uses its own stable key. The transfer reversal equals the reduction in supplier share. The customer receives the service refund plus the proportional customer charge. The commission credit applies only to the service refund. Original price and commission records remain intact.

During an open refund, the web and native job views show a reconciliation message instead of a final balance. Customer-charge job details expose the client payment fields without private Stripe or operation references. The administrator sees the requested amounts in GBP and guidance for pending credits, pending refunds and expired write windows.

After an interruption, open Disputes and inspect the unfinished refunds list. It covers all service types, oldest first, in pages of 20. Each case shows the requested amounts, last available guidance, attempts and deadline.

Use **Reconcile existing payments** first. This action can complete an existing case from matching Stripe records. It cannot start a refund, reverse a transfer or send a new transfer. It remains available after the 23-hour deadline and with the separate refund write flag off, provided the underlying isolated checkout and release configuration still permits evidence checks. Successful closure writes a resolution note in the same transaction. The original operation identifies the approving administrator. The case note identifies the administrator who completed it.

Only if a step is missing and the write window remains open, inspect the case and Stripe history. Resume the existing operation from the payment panel. A verified existing movement is reused. Missing writes stop after 23 hours from the original operation, even when only one step remains. Pending credits, conflicting evidence, further adjustments and expired write windows require reconciliation. Do not create a new operation to bypass these checks.

Finalisation requires the matching available transfer credit where applicable and a successful refund with its available balance transaction. The customer sees the service and charge portions separately. The supplier sees the commission credit, return of funds and remaining balance before retained cost review. Only the administrator sees processing costs. Historical reads cannot issue money.

For a held payment, a dedicated claim blocks competing release until reconciliation. Stripe must initially show no supplier transfer. A full refund records cancellation and preserves original pricing. Only the matching refund operation can resume the claim. The legacy settlement worker skips it.

For a partial refund before transfer, the director authorised the administrator to release the revised supplier share when resolving the dispute. The confirmation includes the customer refund, service charge, commission credit and exact new transfer. The server rejects a different amount. It checks the destination before refunding and again before transferring. A successful refund with matching available balance evidence must precede the supplier transfer. The transfer uses the original charge, its own operation key and the approved destination. On retry, an existing transfer must match all those records. The original approving administrator remains on the operation. This does not change ordinary customer confirmation or staff permissions.

For example, on a GBP 100 service, refunding GBP 40 of service returns GBP 41.20 to the customer, credits GBP 3.60 of commission and releases GBP 54.60 to the supplier if no transfer had been made. This is an arithmetic illustration. No payment was sent during development.

The initial resolution covers one full or partial refund before or after transfer in the isolated sandbox. See the additional refund workflow below. Ambiguous dispute allocations, payout reconciliation and live release remain open. Use the connected laptop and Android emulator in the later device pass.

## Additional refunds after a partial resolution

The isolated sandbox supports an additional administrator approval on a previously resolved partial refund. Enter the additional service amount only. The preview shows previous refunds, the new customer amount including the incremental charge refund, the new commission credit and the incremental reversal. The final refund returns any remaining pennies. No further supplier transfer is created.

The new service_followup_refunds table preserves the first settlement and gives each later approval its own retry keys. Apply the follow-up migration in the isolated environment before using this workflow. The original approval, prior total and previous reversal reference are immutable. Only one unfinished approval can exist per payment. The administrator queue includes interrupted operations. Reconciliation can close a matching operation without a Stripe write. Resume uses the original write deadline and verifies earlier refunds, transfer ownership and available reversal credits before sending anything.

Customer statements show individual amounts and cumulative totals. Supplier statements count the original transfer once, all confirmed reversals and a single net processing cost where agreed. A failed historical refund requires manual reconciliation. Open bank disputes, mismatches and incomplete histories prevent further execution. The verifier accepts at most 100 refunds per payment and requires complete Stripe lists. This is a development limit. The new migration, interruption paths and signed clients still need the scheduled verification pass.

## Bank dispute after partial refunds

For a v3 sandbox booking the administrator can review one final bank dispute after confirmed partial refunds. Stripe and the local dispute must agree. The disputed principal must fit inside the unrefunded payment. A win must restore the full disputed principal. A loss must remove the entire remaining payment so that the service and charge split is known.

The statement includes earlier reversals, verified processing credits, net dispute fees and external receipts once. A final loss credits only the remaining commission and removes the remaining customer charge. The total is checked independently against Stripe movements. Customers see refunds and the bank adjustment separately. The administrator may record cleared receipts. No additional refund, transfer or debit is authorised.

For example, after GBP 30 of refunds against GBP 50 of service, the remaining customer payment is GBP 20.60 and supplier share is GBP 18.20. If the processing cost has already been recovered and the bank retains GBP 15, a win leaves GBP 15 for review. A complete loss leaves GBP 33.20 and credits the remaining GBP 1.80 commission.

Open cases, older agreements, incomplete movements, additional unrecognised reversals, multiple disputes and losses requiring a service split remain in manual review.

## Remaining evidence

The live Mazium account returned empty complete lists for connected accounts, charges, balance transactions, transfers and payouts on 6 December. Neither test fee establishes live pricing. Supplier payment, Connect, payout and dispute costs still need account-specific evidence. The 3% charge is not guaranteed to cover costs.

Keep live bookings and payments off. Reconcile retained costs, partial refunds, disputes, commission credits and reversals against the new agreement before release. Continue signed role and device journeys, supplier eligibility, routing, comparison and release checks in the [acceptance register](PROPORTIONAL_REFUNDS_2026-12-05.md). This is partial evidence for #1053. The verified register remains 33 of 48 criteria, weighted 63.21%.
