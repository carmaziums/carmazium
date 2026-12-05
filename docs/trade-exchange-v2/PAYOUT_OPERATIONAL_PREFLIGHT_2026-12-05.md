# Connected-account payout preflight — 5 December 2026

This read-only check verified the existing synthetic Stripe sandbox provider. It created no payout and changed no account, bank destination, payout schedule or production setting. The observed balances predate the new full-refund scenario and were not treated as funds owned by that scenario.

## Observed sandbox state

Source: [sanitized API evidence](evidence/sandbox-payout-readonly-preflight.json). Amounts are GBP test balances.

| Item | Observed value |
| --- | --- |
| Connected account | GB Express; Express Dashboard |
| Readiness | Details submitted; payouts enabled; transfers active; no currently due or past-due requirements |
| Schedule | Daily, with a seven-day delay |
| Available balance | £0.00 |
| Pending balance | £871.29 |
| External destinations | One default GB bank account; status `new`; standard and instant methods advertised |
| Test-fixture match | Bank suffix matches Stripe's published UK successful-payout fixture; no observed suffix match to its UK failure fixtures |
| Existing payouts | None; complete returned list, no further page |

A suffix match is supporting context, not independent proof of the full bank number or a completed payout. No bank identifiers are retained in this evidence.

## Existing application and operational boundary

The application reconciles held service settlements every five minutes and refreshes connected-account readiness from Stripe. Its provider earnings report released transfers to the connected balance. These checks do not establish that money reached an external bank. The inspected payment handler has no `payout.paid` or `payout.failed` handling; no dedicated application payout alert ownership was verified.

Stripe exposes the connected account's payout status in its Dashboard and sends payout lifecycle events. An Express account holder manages external bank details, while the platform can manage payout scheduling and manual payouts. The operational acceptance gate therefore still needs a named owner and an observed success/failure/retry process, whether fulfilled through Stripe monitoring or application functionality.

## Limits on the next test

The currently available balance is zero and there is no historical payout to inspect. A new success test requires a separately approved funding and payout plan. A bank-failure test ordinarily needs an appropriate Stripe test destination; none was observed, and changing or attaching bank details is outside the current scope. An insufficient-balance API rejection would not prove an eventual bank failure.

Only a pending manual payout can be canceled. Stripe documents payout reversal for US and Canadian connected bank accounts, so a GB paid sandbox payout must not be described as having a guaranteed neutral cleanup. No new payout or bank change was attempted. Real-bank delivery, production fees and real-world adjudication remain unverified.

Primary references checked on 5 December 2026: [Connect testing](https://docs.stripe.com/connect/testing?accounts-namespace=v1), [Manage connected-account payouts](https://docs.stripe.com/connect/manage-connected-account-payouts), [Create payout](https://docs.stripe.com/api/payouts/create), [Cancel payout](https://docs.stripe.com/api/payouts/cancel), [Reverse payout](https://docs.stripe.com/api/payouts/reverse).
