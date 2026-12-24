# Account-specific Stripe fee and setup review

Read-only inspections on 5 December 2026 through the existing authenticated laptop Chrome session. Private account identifiers, account URLs, keys and customer information are omitted.

## Fresh afternoon inspection

A separately owned tab authenticated to the live Mazium account. Settings, Plans and fees, fee history, Connect platform profile and current platform setup all loaded successfully. This supersedes the early-morning loading limitation below; it does not establish a complete fee contract.

The account Plans page displayed Radar Standard at GBP0 per screened transaction, Billing pay-as-you-go at 0.7% of Billing volume, Invoicing Starter at 0.4% per paid one-time invoice, Tax Basic at 0.5% per no-code transaction or GBP0.40 per API transaction, Data Pipeline at GBP0.002 per row after 5,000 free monthly rows, and Workflows at GBP0.013 per step after 10,000 free monthly steps. These are displayed product plans, not proof that Trade Exchange incurs those charges. No Payments/Connect processing schedule was listed. Do not apply these product rates to marketplace transactions or activate these products.

The Fees page, filtered to Mazium and 1-30 November 2026 by balance transaction date, showed no results. No export, schedule or report generation was requested. An empty report does not establish zero fees or the contracted card, Connect, payout, FX, refund or dispute rates.

The historical Connect profile described direct seller payments. The linked current Platform setup also displayed:

| Setup selection | Displayed value |
|---|---|
| Funds flow | Connected accounts collect directly from buyers using direct charges |
| Negative-balance responsibility | Stripe; controller losses.payments: stripe |
| Processing fee payer | Seller account; controller fees.payer: account |
| Dashboard | Full Stripe Dashboard |
| Requirements/onboarding | Stripe collects requirements; hosted or embedded onboarding |

This page describes selected setup recommendations. It is not evidence of each connected account's actual controller properties, actual transaction flow, contractual chargeback liability or implemented backend behavior. The reviewed Trade Exchange code creates platform charges and later source-linked transfers. **Reconcile that discrepancy with actual platform/connected-account configuration and the intended funds flow before activation.** Do not silently switch integration models or alter account settings. The director's supplier-loss decision governs the new commercial policy; this UI does not automatically implement supplier recovery or supersede that decision.

No payment, transfer, refund, payout, settings change, agreement acknowledgement, key inspection, product activation or external message was performed. The original sandbox tab was untouched. The separately owned inspection tab was closed.

## Earlier inspection retained for provenance

At approximately 03:35-03:41 UK time the live Home page authenticated, but Settings remained loading even after one bounded reload. No contracted schedule was obtained then. The afternoon check resolves that page-access limitation, while the actual contracted fees and charge-model reconciliation remain open.

## Read-only connected-account corroboration

The authorised live-account API request `GET /v1/accounts` with limit 100 returned an empty list and `has_more: false`. There are no connected accounts visible through that platform listing to inspect for actual controller settings or provider payout readiness. This does not prove that setup recommendations prevent a different supported integration, and it does not establish a provider's eligibility. No connected account was created or modified. Reconcile the intended existing platform-charge/transfer flow and genuine provider onboarding before activation.
