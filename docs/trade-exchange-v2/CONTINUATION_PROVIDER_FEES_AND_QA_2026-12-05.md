# Continuation checkpoint: provider fee decision and QA corrections

5 December 2026. Existing draft PR #1061, branch `feat/tradexchange-direct-bookings`, parent tracker #1046. No new PR was created. The verified component score remains **63.21%**; this is not production readiness.

## Decisions resolved

The director explicitly confirmed that providers pay processing fees in addition to CarMazium's 9% commission, and bear any processing fee retained after a refund. Do not ask either decision again. See [the recorded policy and calculation evidence](PROVIDER_PROCESSING_FEE_DECISION_2026-12-05.md).

The pure versioned calculation and provider-facing preview wording are implemented. Checkout, settlement, accepted policy persistence, canonical Stripe fee reconciliation, invoices and liability recovery are **not yet connected** to the new calculation. Historical agreed amounts remain intact. Production marketplace activation and deployment remain blocked.

## Preserved implementation

- `a474788311cbe941e600e394d83de4b385315c37`: isolated QA generated-scheme correction and sanitized APK failure diagnostics.
- `056fe78cc`: personal Saved Providers across backend, web and native; additive migration, actor-only authorization and canonical business identities.
- `5681fa2e74a2f2608bd448f1eea3521dfeec048e`: provider-paid processing decision, refund liability calculation, truthful earnings preview.
- `4268712446d4728baf0ce34c5ed19ca92201741b`: readable native job lists and fixed-price My Work entry.
- `7b61a334162d351e2e26e48e71a686cfa9b295cb`: QA-only removal of disabled Stripe SDK callback activities; corrected completed-count fixture import and provider-link selector.

All **13 pull-request CI workflows passed at 7b61a334162d351e2e26e48e71a686cfa9b295cb**. Backend deployment was skipped. The disposable PostgreSQL job passed, including the 17 Saved Providers checks. Its broader initial group reported 430 passed and 14 skipped; do not count skipped cases as acceptance. Further database groups reported 19, 97, 13 and 51 passing checks; do not treat these potentially overlapping groups as a new completion percentage.

Previously recorded local continuation results: 141 rendered/shared saved-provider and surrounding journey checks; 134 backend saved/catalogue/comparison unit checks; 96 fee/pricing/knowledge checks; 117 isolated normal-host and checkout-boundary checks. Native, web and backend TypeScript passed. These sets overlap other reports and are not an additive unique-test total.

## Signed Android build

Run [47507886855](https://github.com/carmaziums/carmazium/actions/runs/47507886855) compiled successfully but the signed-artifact guard rejected incoming Stripe SDK callback schemes. Its sanitized diagnostic artifact is 15927354604. Four merged library activities caused the failure; the correction adds QA-only manifest merge removal entries, preserves the normal MainActivity, and keeps the strict compiled-APK rejection checks. Four focused local plugin/guard checks passed; full source CI passed subsequently.

Run [47509339649](https://github.com/carmaziums/carmazium/actions/runs/47509339649) was already running against 4268712446d4728baf0ce34c5ed19ca92201741b before this new diagnosis. It does not contain the Stripe callback correction.

The corrected exact-source run [47510275247](https://github.com/carmaziums/carmazium/actions/runs/47510275247), workflow run 168, was successfully requested through GitHub's browser UI and independently observed pending through the GitHub connector. It targets **7b61a334162d351e2e26e48e71a686cfa9b295cb**, `normal-loopback`, not production. Its signed-artifact result and device acceptance are still pending at this checkpoint. Do not install an unverified APK or count a queued build as passed.

## Laptop and authenticated checks

DESKTOP-LPIB4R3 stopped responding during this continuation. A read-only remote process request timed out; the device list still labels it Online but its last-seen timestamp is stale. The director was asked to keep it awake with Desktop Commander connected. No reply has been received at this checkpoint.

The Windows worktree remains at the earlier pushed 4268712446d4728baf0ce34c5ed19ca92201741b plus preserved unfinished files. The subsequent QA/test correction was committed through GitHub with an expected-head lease. **Fetch and fast-forward carefully on reconnection; do not reset, clean or overwrite the existing uncommitted checkout harness, QA-host changes, release-web evidence or screenshots.** Inspect status and conflicts before synchronizing.

Existing QA API3110/Metro8096 and adb reverses were preserved. Only the production package was observed installed before disconnection. The new QA APK must use `uk.carmazium.qa`, a separate debug signer, loopback API and disabled OTA, and must leave `uk.carmazium.app` intact.

Apple App Store Connect and Microsoft Partner Center still required authenticated dashboard access after refresh. The director was asked to sign into the existing tabs. Store approval remains unconfirmed.

A separate owned Stripe browser tab was used for read-only account pricing inspection. Live Settings loaded, but November Fees showed no results; this does not establish zero fees or a contracted card/Connect rate. Product plan pricing was visible, but was not treated as the card-processing contract. No Stripe settings or money operations were changed. The original sandbox tab was preserved. The separate inspection tab could not be closed after the laptop disconnected; its target is recorded in the laptop temporary file `cm-stripe-fee-tab-20261205.json`.

## Next actions

1. Verify the corrected signed-APK run and its exact source/package/signature/network/OTA evidence. Resolve any real guard failures without relaxing the isolation boundary.
2. Restore laptop access, preserve unfinished work, synchronize the source, then install only the verified separate QA app and complete authenticated native Saved Providers and continuous booking journeys.
3. Integrate the approved provider-fee policy with persisted acceptance and canonical fee receipts; complete refund/liability reconciliation and authenticated sandbox evidence.
4. Finish the documented geography/operating-base and data-rights gates, payment/dispute/payout acceptance, and release/store verification. Preserve the existing explicit owner-granted staff purchase permission.
5. Update acceptance only when evidence meets each gate; retain the 63.21% score until then.
