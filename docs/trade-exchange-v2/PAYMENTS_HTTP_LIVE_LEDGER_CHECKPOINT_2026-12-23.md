# Payments HTTP replay and live ledger availability — 23 December 2026 UK

Scope: #1053 / monetary #1052. Evidence-only checkpoint (0.5 planned point, no formal acceptance proposed).

## Recovered completed HTTP test evidence

The prior specialist run's isolated temporary directory `cm-payment-http-ff0a5496-0bf8ffc0` contains the completed 19:50 UK replay, not yet recorded in the PR discussion. The Git archive's embedded commit is `ff0a5496b99731c468a4762b39f454cd609f0088`. Its backend tree is unchanged in Director candidate `2447754d8701f0ae8fd0e80f1760d015620d51b3` (git diff exit 0). Verified normalized text identity of the extracted HTTP test, canonical payout monitor and Prisma schema against the latter commit; raw hashes differ due to line-ending normalization.

- `src/services/service-settlement.http.integration.spec.ts`: 18/18 passed, one suite, no skips, 41.218 s. Saved stderr log SHA-256 `d0c899561f0ed7e8202b9b07f3d155fed3558dc9baF8fa2f6a4d0652cabf70b8` (case-insensitive).
- PostgreSQL 17.12 isolated fresh pgdata3 cluster listened on 127.0.0.1:5432; schema synchronization succeeded in 1.15 s. This was the prior run's local port, not a separately allocated nondefault port. Shutdown confirmed at 19:50:55 UK. No existing shared server was modified in this checkpoint.
- HTTP replay covered administrator/current role and actor validation, invalid settlement payloads, payout inclusion pagination/latest-state mismatch, unavailable/related evidence, locally signed payout event concurrent replay/later failure, protected receipt and historical job obligations, uncertain reversal recovery, retry after notification persistence error and throttling.
- Existing bounded 4-second/zero-retry SDK options are explicitly asserted. The logged synthetic notification duplicate-key error is expected failure/retry coverage; the missing private-storage config is an unrelated test environment warning.
- No fresh Jest invocation this checkpoint; these are recovered and independently source-checked prior-run results, not Stripe-origin signatures, real bank receipt, production or new financial operations.

## Fresh authorized live GET-only check

On 23 December UK, selected the named Mazium live context, distinct from Mazium sandbox. All six completed Stripe GET list calls returned empty arrays with `has_more=false`: connected accounts, all balance transactions, and filtered transfer, stripe_fee, charge and payout balance transactions. This establishes no returned live ledger evidence in this authorized context, not a claim about other accounts or a proof of fee-payer configuration for a future provider. No customer-level data or credentials retained. No API writes.

Owner confirmed standard pricing, no bespoke agreement. Official UK Connect pricing https://stripe.com/gb/connect/pricing distinguishes Stripe-set pricing from platform-set pricing (£2 per active account/month and 0.25% + 10p per bank payout in the latter published model). Do not attribute those rates or sandbox fees to an actual live connected account without applicable configuration evidence. https://support.stripe.com/questions/managing-connect-payout-failures?locale=en-GB confirms connected event monitoring is required. Existing dispute-fee contractual restrictions unchanged: no automatic supplier debit of unattributed fees.

## Next gate

Director can record the recovered HTTP replay as evidence for integrated bounded payout monitoring. Still need an exclusive approved Stripe-origin sandbox endpoint/forwarding route, actual signed post-transfer disputes and bank payout evidence, real account-level fee-payer and fee evidence (or explicit documented prelaunch absence acceptance), permitted recovery and VAT/net contribution determination. No production, sandbox mutation, payment, refund, transfer, dispute, deployment, spend or master-register edit this checkpoint. No formal acceptance credit.
