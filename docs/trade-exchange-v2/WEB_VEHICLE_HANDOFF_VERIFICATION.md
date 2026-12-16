# Website selected-vehicle handoff — 4 December 2026

Continues draft PR #1061 from e5b4d8900468521a37c0e9102ac7483a3e81d49a. No production activation or release.

## Behaviour

Existing delivery/inspection entry URLs, including /new and collection/recovery variants, now enter the gated marketplace without mounting legacy draft forms. The service availability flags still apply. Guests may browse; authenticated quotation/booking requirements remain enforced by the existing API.

The selected listing, bounded registration and title survive provider browsing, comparison and provider calculation. Account, provider or query changes remount the quotation scope. Vehicle hints stay separate from discovery, price, address and capacity requests; only the final booking receives listingId alongside vehicle details. The backend remains authoritative for access and canonical identity, using the implementation in the preceding native checkpoint.

Booking retries preserve the original vehicle payload. Late results cannot navigate a changed listing/account/quotation. Self-collection remains available for linked transport, does not create a service job and does not mark the vehicle collected. Historical jobs and flag-off forms remain unchanged.

## Validation

- 271 dashboard/service regression cases passed, including the 13 new website cases, 29 quotation lifecycle cases and nine comparison cases. The 51 focused cases are a subset, not an additional total.
- Actual React components were exercised through all four categories: comparison, provider, postcode quotation, address quotation, availability, hold and direct-booking handoff. APIs, auth state and routes are synthetic. Account-switch and retry/late-response tests use the same actual components.
- Actual laptop Chrome ran all four categories with a loopback in-memory fixture. No real auth, booking, payment or external HTTP request was used. CSP disables network connections; the browser's embedded data-image date icon is allowed and is not an external request.
- Eight light/dark layout cases at 320, 390, 768 and 1440 pixels, plus dark 390-pixel 130% text, passed without horizontal overflow. Registration controls measured at least 44 pixels high and 16-pixel text. Phone screenshots were visually inspected.
- Web TypeScript, Next production build with the marketplace flag enabled, 119 existing knowledge fingerprints and whitespace checks passed. The build had the expected missing-public-Supabase-environment warning in the isolated configuration; authenticated acceptance is not claimed. Final CI is recorded on the PR's exact commit.
- The first broader test run exposed an older comparison harness missing the new helper import. It now loads the actual helper. A sign-in fixture URL initially appended fields after the fragment; it now sets URLSearchParams, and the account-switch case passes.

[Machine evidence and source hashes](evidence/web-vehicle-handoff-20261204/verification.json)

[Delivery light](evidence/web-vehicle-handoff-20261204/delivery-light-390.png) · [Delivery dark](evidence/web-vehicle-handoff-20261204/delivery-dark-390.png) · [Enlarged text](evidence/web-vehicle-handoff-20261204/delivery-dark-enlarged.png) · [Inspection light](evidence/web-vehicle-handoff-20261204/inspection-light-390.png)

Reproduce using scripts/marketplace-vehicle-browser-fixture.mjs and scripts/verify-marketplace-vehicle-browser.cjs with the authorized laptop's Chrome CDP port 9223. The fixture binds only 127.0.0.1:3115 and expires after 20 minutes. The verifier creates and closes its own browser tab. Sources contain only synthetic data.

## Remaining purchase-context cutover

Source review found a separate route not covered by generic listing hints:

| Entry | Current behaviour | Required before redirect |
|---|---|---|
| ArrangeDelivery in won auctions and accepted retail offers | Creates/reuses /services/jobs/from-purchase with auctionId or offerId | Preserve server-validated purchase ownership, accepted offer or ended auction state, buyer fee/sale conditions, source association and retry identity |
| ArrangeInspection in won auctions | Creates/reuses /services/jobs/inspection/from-auction | Preserve sourceAuctionId, resolved business buyer, paid buyer-fee and sale checks, pre-approved-handover eligibility, duplicate active-job recovery and inspection/refusal linkage |

The direct marketplace booking API currently accepts listingId, not a purchase source. Generic vehicle linking does not establish the auction inspection contract. These two purchase components are deliberately unchanged until a source-aware backend and web/native adapter pass joint tests. The baseline inventory's NAV-241/NAV-242 classifications are corrected: these are new-job creation/recovery entry points, not merely historical notifications. Existing job detail URLs still need preservation.

Full authenticated installed-app/web continuity, purchase-source handoff, saved providers/reviews and the complete #1054 compound criterion remain open. This checkpoint adds no acceptance credit: **55.21% verified component acceptance / 44.79% remaining**. Emulator checks remain permitted; no physical handset is required to continue development. No merge, deployment, production migration, store release, live booking/payment activation or account change occurred.

## Main-branch preservation

Main advanced to 2a474f2000fc3bc4e403033ef605ee9ab20f575f with controlled SimpleDMS access deadlines and default-off Phase One observations. The development branch incorporates those changes. The schema merge retains both independent MarketplaceDiscoveryLocation and SimpleDmsObservationState models and their relations; the reviewed schema fingerprint reflects both. No migration or partner activation was run. Final merge-head CI is recorded on PR #1061.

Merged-source checks passed: Prisma schema validation/client generation, backend TypeScript, 123 affected partner/discovery tests (one credential-dependent external test skipped), 15 evaluation-classification guards and all 119 knowledge fingerprints. Schema tooling used a synthetic non-listening localhost URL and made no database change.
