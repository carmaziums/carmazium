# Director visual reference implementation — 2 December 2026

Continues #1046 and draft PR #1057. No separate website, public route, business identity, registration flow or dashboard was created.

## Reference review

Both supplied files were opened. All six PDF pages were rendered and visually inspected; the HTML layouts, CSS and text were read. The designs cover the homepage, provider catalogue, shared profile/calculator, existing dashboard, inspection packages and integration acceptance. The mockup's fictional businesses, reviews, prices and verification were not imported into production data.

Source fingerprints:

- HTML: `3597d02452047f00eb7fdf51b8193f8d830dbad1e007652dc13b1ba8f59919af`
- Six-page PDF: `8b329ce961f065ceb9a9ec58cfc6a8feca0fc84f3ad01ec812b8eaf5e28dc0c3`

Existing CarMazium red actions, theme tokens, buttons, auth context, shared profile and responsive retail filter panel remain authoritative. The reference's standalone document and hardcoded brand identity are not new application pages.

## Implemented changes

| Reference | Existing destination and change | Verified boundary |
|---|---|---|
| Homepage | Gated `/auctions` overview now has four equal photographic cards, full-card links, red Browse Providers actions and one account-aware Become a Service Provider CTA. Removed the redundant bottom auction/retail/legacy-job links. | All four images loaded at 1440px and 390px; no horizontal overflow. Guest CTA uses existing `/become-a-partner`. Signed-in routing reuses existing auth logic; live signed-in activation not re-proven here. |
| Provider cards | Existing catalogue cards use larger stored logos or an honest placeholder, prominent red quote action, simpler service-verification wording and the same canonical profile ID. | Synthetic inspection card opened `/profile/qa-business#service-inspection`; no new-job link in the replacement inspection marketplace. No invented town, distance, reviews or completed-job count. |
| Shared profile/calculator | Existing service sections show inputs and quote summary side by side on wide screens, stacked on mobile. Itemised total is more prominent. Date is optional for the initial server quotation. | Browser accepted blank date for both transport and inspection. Inspection required one location and package. Mocked £75 display exercised itemisation and no checkout. This is not live road-routing or booking evidence. |
| Dashboard | One reusable editor for delivery, collection and recovery. Copy saved settings into another transport draft; separate saves and approval retained. Two-column layout, multi-day hours, copy hours, interactive holiday calendar and automatic readiness checks. | Browser copied delivery into collection, applied Tuesday/Wednesday hours, selected 25 December, saved revision 2, and automatically received the service-insurance blocker. Publish stayed disabled. All four editors had no overflow at 390px. |
| Provider earnings | Configured simple pricing/minimum/base/VAT preview with integer-pence half-up 9% fee and remainder allocation. | £200 => £18/£182; short/long mileage, rounding and VAT tests pass. UI explicitly distinguishes proposed allocation from approved net payout. Unsupported advanced rules do not receive a misleading preview. |
| Inspection | Existing package editor shares the same dashboard, availability controls, earnings preview, catalogue and public profile. | Synthetic £200 package rendered £182 allocation; one-location, date-optional calculator submitted to the isolated API. Travel charges/diagnostic automation remain outstanding. |

Copying creates a deep copy of configuration fields only. It cannot copy capability IDs, approval, publication or historical pricing versions. Source settings remain unchanged. Applying common hours explicitly replaces only selected days to avoid duplicated capacity. Browser unload and internal-link warnings plus save/discard before switching services protect ordinary unsaved-edit navigation; browser-history traversal still needs a dedicated acceptance test.

## Photographs

Four free commercial-use photographs were downloaded, visually inspected and self-hosted. Sources, photographers and licence review are recorded in `CATEGORY_PHOTOGRAPHY.md`. No paid image subscription or external runtime image API was activated. Photographs illustrate service categories, not participating providers or endorsements.

## Verification evidence

Implementation on PR branch: `33e88165`; Node 20 CI test-harness correction: `74717803`. The initial CI failure was `node: bad option: --experimental-strip-types`, corrected by using the repository's existing TypeScript transpilation pattern. CI runtime was not changed.

At `74717803`, all eight workflows passed, including Web Listing CI run 46914265289 and Backend CI run 46914265703. The latter passed 2,485 backend unit tests (109 skipped) and 105 real PostgreSQL integration tests in 15 suites; full synthetic backup/restore matched all three marketplace tables and RLS. Production deploy and paid model evaluation were skipped. Local focused backend suite: **110 passed, 10 database-dependent cases skipped locally**. Web editing/legacy compatibility regression selection: **38 passed**. Frontend and backend TypeScript checks passed. The new editing tests are included in existing Web Listing CI.

Browser evidence is actual laptop Chrome with 1440px desktop / 390px mobile emulation against the isolated local API. Synthetic identity, eligibility, rates and route response are explicitly test data. These checks are not authenticated real-account, actual road mileage, production publishing, capacity reservation or payment acceptance.

Screenshots in `evidence/`:

- `visual-reference-home-desktop.png`, `visual-reference-home-mobile.png`
- `visual-reference-transport-desktop.png`
- `visual-reference-settings-desktop.png` (inspection editor)
- `visual-reference-inspection-settings-mobile.png`
- `visual-reference-inspection-marketplace-mobile.png`
- `visual-reference-calculator-desktop-fixture.png`, `visual-reference-calculator-mobile-fixture.png` (synthetic quotation; actual section captures)

The full-page captures include the existing footer; fixture store labels are not evidence of actual store status. The local fixture route is created only on explicit opt-in, is untracked and must not ship.

## Navigation and remaining acceptance

`/auctions` is the established TradeXchange overview. Vehicle-auction browsing remains `/auctions/browse`; auction details/bidding and backend auction APIs are unchanged. The old observed profile 404 was caused by a missing synthetic profile-read endpoint; the canonical route now rendered successfully in the local fixture. Real-account profile/navigation verification is still required.

The replacement marketplace has no competitive service-bidding entry points. Production legacy creation is not yet retired because the safe replacement booking/payment journey is incomplete. Historical job lifecycle and obligations remain intact.

Remaining engineering includes verified base coordinates and town/region data, radius/availability/price filtering, universal journey comparison, transport-method/condition/equipment eligibility, advanced price editing, inspection travel charges, booking capacity/state machine/completion, test payments and native integration. No fictional location or availability has been used to fill those gaps.

External gates include actual current service-insurance approval, suitable signed-in staging, approved routing cost/retention arrangements, and test payment access plus commercial/tax approval. Core KYC does not substitute for service insurance.

Backend and frontend implementation progressed; isolated browser verification progressed. Migration readiness remains the previously rehearsed additive migration and CI backup/restore checks; no new migration is introduced by this visual change. Native implementation and payment activation are unchanged. Production readiness and complete authenticated end-to-end acceptance remain unmet. The conservative weighted final-acceptance score stays at the existing 0% complete-journey gate; this is not a code-completion estimate.

Additional expenditure initiated: £0. No production migration, production deployment, live payment, account merge, record deletion or app-store submission.
