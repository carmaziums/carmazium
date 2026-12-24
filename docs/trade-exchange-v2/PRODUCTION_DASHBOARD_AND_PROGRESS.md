# Production dashboard and progress — 2 December 2026

## Released
PR #1059 pricing previously merged at 99d82a6491570bd8594fdb3a2d9178c74c12c08b. Named competitor figures still require equivalent VAT/mandatory-fee confirmation.

PR #1057 merged at 297f3851f27d2b6be4a126093c4d40831a86b1ff, preserving SEO parent 022e39b4b1cdb6203967bf4113616f944814b504.
[Main workflow 46975029456](https://github.com/carmaziums/carmazium/actions/runs/46975029456) succeeded. Fly image registry.fly.io/carmazium-hjoh9w:deployment-01M8WB14H21X5T7TD0PWH1TVZB, digest sha256:2f06ecd4b28e92de688d0c6115d787931f788734e98bee86c2476253075453e4.

Dashboard-enabled Vercel deployment dpl_9KMDRgQ2cv7FRLknXWTcTb2i8d2G is READY on carmazium.com and www.carmazium.com, at the exact merge above. BUSINESS_DASHBOARD_ENABLED and NEXT_PUBLIC_BUSINESS_DASHBOARD_ENABLED are enabled. Marketplace/provider/routing/booking/payment activation remains separate and disabled. No production migration, account merge, deletion or store submission occurred.

## Evidence
Main: 2,528 backend tests passed (123 skipped); 119 real PostgreSQL tests in 16 suites passed; runtime-image security/compatibility and synthetic backup/restore passed.
Paid pre-merge evaluation initially failed without its summary; retry passed 155/155 unique synthetic cases. Main independently passed 155/155. Key permissions, fees, private-data and payment-state answers were manually reviewed. Legacy service guidance remains while the replacement is disabled.
Release-only paid approval variables were cleared/reset after successful deployment. Necessary expense authorisation persists. Paid usage occurred; actual billed total remains unreconciled, so this is not described as zero-cost.

The live authenticated API returned 200, 11 cards, no metric errors and the genuine insurance alert. Marketplace catalogue/private offering endpoints still return 404. Retention verification was dry-run with zero deletions. Terms notices remained 1,941 before/after, pending zero.

Actual production Chrome at 320/360/390/430/768/1024/1440px: 2/2/2/2/3/3/4 columns within the existing shell, no horizontal overflow, 11 cards and essential alert present. A colour change saved through the real API and survived reload; original ocean colour restored. The initial automation clicked during a refresh while Customise was temporarily disabled; the corrected check waited for enabled controls. No application fix was necessary.

[Live checks](evidence/dashboard-production-checks.json) · [390px](evidence/dashboard-production-390.png) · [1440px](evidence/dashboard-production-1440.png) · [Disabled marketplace](evidence/dashboard-production-marketplace-gates.json)

Viewport testing does not establish physical Android/iPhone acceptance.

## Weighted component assessment

[5 December reconciliation of all 15 remaining criteria and the new refund exercise](PROPORTIONAL_REFUNDS_2026-12-05.md).
This reconciles demonstrated component acceptance using existing issue checklists and the director's weights. It is not a percentage of live customer journeys or commercial readiness. Earlier 0% complete-journey reports used a different measure: the new Find → Compare → Calculate → Book → Pay → Complete journey still has not passed final acceptance.

The table is the current assessment; dated checkpoints below retain their historical percentages. Partial compound criteria earn no credit. Evidence includes explicitly scoped staging and integration tests. Procedural constraints (no unauthorised paid activation; do not equate compilation with acceptance) are not scored deliverables. P2 remains tracked separately in #1056 with no separate weight in the existing register.

| Area | Weight | Verified component items | Weighted points |
|---|---:|---:|---:|
| Audit/navigation #1047 | 5 | 3/5 | 3.00 |
| Marketplace/storefront #1048 | 15 | 6/6 | 15.00 |
| Geography/routing #1049 | 10 | 4/6 | 6.67 |
| Pricing/quotations #1050 | 15 | 4/5 | 12.00 |
| Dashboard/service management #1051 | 10 | 7/7 | 10.00 |
| Booking/completion #1052 | 10 | 4/7 | 5.71 |
| Payments/payouts #1053 | 15 | 0/2 | 0.00 |
| Web/native integration #1054 | 10 | 3/4 | 7.50 |
| Security/release #1055 | 10 | 3/6 | 5.00 |
| Total | 100 | 34/48 | **64.88** |

Director update (5 December, original-scope deterministic-pricing reconciliation): **63.21% component acceptance; 36.79% remains**. The first #1050 criterion is accepted under the existing component-evidence standard, adding three points; universal comparison remains open. This is development acceptance, not certification that 63.21% of the marketplace is live. Dealer pricing is outside these Trade Exchange weights; its named comparison remains pending.

### Credited items and boundaries
- #1047: source/navigation inventory, shared profile/KYC authority, historical preservation. Full role/device audit and complete click measurement remain open.
- #1048: reused routes/logos/profile, eligible unique catalogue, grid/list/search, service anchors, privacy restrictions. Genuine statistics acceptance is now supported by the existing canonical review aggregate, a read-only production source check and the tested settled-job counter. Catalogue eligibility evidence uses isolated fixtures, not published production providers. See GENUINE_PROVIDER_STATISTICS_VERIFICATION.md.
- #1049: separate collection/destination coverage; fail-closed routing; actual UK postcode/property road-routing acceptance through the current Google integration. Indexed postcode coverage plus radius/region discovery now has real PostgreSQL scale/query-plan/privacy and public-source ingestion evidence. Full geography, verified operating-base coverage and retention/cost terms remain open. See CURRENT_ROUTES_NETWORK_VERIFICATION.md and INDEXED_DISCOVERY_VERIFICATION.md. Full application geography/quotation continuity is not claimed.
- #1050: deterministic fixed/per-mile/tiered pricing, minimums, supplements/discounts, route-leg deduplication, explicit VAT and exact 9%/91% penny allocation; authoritative expiring immutable snapshots; inspection packages; tampering rejection. Universal comparison remains open. The original criterion does not require hourly billing; this remains an optional unscored direction. Real-geography, normal/signed-app lifecycle, commercial and release requirements retain their separate gates. See the exact evidence reconciliation below.
- #1051: existing workspace, independent eligibility, shared identity/logo/KYC, routine draft controls, advanced grouping, incomplete providers unpublished. Authorised add-capability reuse now has integrated real-authenticated UI/controller/private-storage/Stripe-sandbox acceptance through final approval, with Android document visibility and unchanged shared core KYC. See AUTHENTICATED_CAPABILITY_ACTIVATION_VERIFICATION.md. Normal installed-app navigation and production publication are not credited here. Extra customization gates still include staff, financial and native-device acceptance.
- #1052 (updated 3 December): legacy obligation/self-collection preservation, instant/provider-confirmed booking, transactional capacity and idempotency are verified in development. Real PostgreSQL lock/concurrency/duplicate tests and the signed-in four-category sandbox checkout/completion/transfer journeys support this credit. Instant mode has PostgreSQL acceptance; provider-confirmed mode has browser acceptance. Full real-address routing/repricing acceptance, completion codes/evidence and complete cancellation/dispute requirements remain open.
- #1053: neither compound commercial/payment gate has fully passed. The existing Mazium sandbox is accessible and all four hosted checkout-to-transfer happy paths are verified. Actual live fees, VAT/liability/net contribution and the complete failure/refund/chargeback/payout/reconciliation matrix remain open. No live payment was made or activated.
- #1054: legacy entry-point inventory, historical retention/backward app compatibility, and the current read-only store-status inventory. Real HTTP/PostgreSQL checks preserve seven historical states for unscoped older clients; installed Android 1.0.2 (145) navigation and account continuity were checked. Official public store availability is recorded; Apple review and Microsoft pending submissions still need authenticated confirmation before release. This credit is the status check, not release approval. Full cross-market/native journeys and signed-build/emulator/push acceptance remain open. See HISTORY_APP_COMPATIBILITY_VERIFICATION.md and STORE_STATUS_CHECK_2026-12-05.md.
- #1055: ownership/staff/eligibility/privacy tests; additive migration/backup/restore rehearsal. Complete new payment/concurrency/routing integration, signed-device journeys, accessibility/performance/SEO and marketplace cutover monitoring remain open.

Supporting evidence: [release verification](release-verification-2026-12-02.md), [compact correction](COMPACT_DASHBOARD_CORRECTION.md), [navigation inventory](navigation-plan.csv), [pricing implementation](UPDATED_DESIGN_PRICING_IMPLEMENTATION.md), CI and live checks above.

## Rollback / remaining work
Pre-merge Vercel rollback: dpl_75bhvN7RME6Ma87iQCmcrNY8cEFt. Merged code with dashboard off: dpl_4Kjhv2P2E68XFM7VXdNgv2A5UCJF. Disable/rebuild the web flag or restore that deployment; disable backend dashboard flag if necessary. Preserve preferences and all history/financial records.

Remaining: geographical matching, universal comparison, eligible provider publication, reservations/bookings/capacity, completion, approved tax/payment/refund/payout arrangements, sandbox reconciliation, controlled marketplace migration, device verification and legacy cutover. Advanced return journeys/multi-vehicle optimisation/new categories remain outstanding. **Trade Exchange 2.0 is not commercially operational.**

Post-activation signed-in checks passed: dealer and provider routes display the shared dashboard; auction and retail routes remain available with successful APIs and no 404/sign-in loop. See [post-activation smoke](evidence/dashboard-postactivation-smoke.json).

## 3 December acceptance reconciliation

[Hosted checkout verification](HOSTED_CHECKOUT_VERIFICATION.md) adds three fully evidenced development booking criteria to #1052, increasing its count from 1/7 to 4/7. Calculation uses the existing weights and unrounded fractions: 43.6666667 + 3 × (10/7) = **47.95% credited**, **52.05% remaining**. No payment/commercial weight was added. This is verified component acceptance, not production or commercial availability. Browser evidence still uses synthetic local eligibility/road routes; native physical-device acceptance remains open.

## 3 December routing continuation

Resumed the existing clean branch at 1b12de71; all nine workflows passed. PR #1061 remains draft. Hardened actual routing code to verify UK endpoint identity and property-level full-address resolution before pricing; fixed duplicate provider postcode display using the existing helper. [Implementation, test counts and remaining dependencies](ROUTING_ADDRESS_VERIFICATION.md).

These changes have mocked-HTTP regression coverage; no real Maps credential was available in the checkout and no genuine road journey is claimed. Weighted acceptance remains **47.95% credited / 52.05% remaining**. No new production deployment, migration, payment activation or store release.

## 3 December payment failure continuation

The existing signed webhook now reconciles direct-booking Checkout expiry and delayed failure, checks fresh Stripe state, preserves uncertain/paid reservations, and atomically expires verified unpaid bookings without erasing financial history. [Implementation and evidence](DIRECT_BOOKING_FAILURE_RECONCILIATION.md).

Targeted payment checks and 52 real PostgreSQL cases passed, including signed duplicate/tamper and capacity races. New failure scenarios use mocked Stripe API responses; they do not establish network-delivered sandbox failure acceptance. #1053 remains uncredited. Weighted acceptance remains **47.95% / 52.05% remaining**. Production and store release states are unchanged.

## 3 December secure completion continuation

New direct bookings now require a customer-generated expiring code, private completion files and provider summary. Code consumption, provider completion and retained proof share one database transaction; concurrent guesses/uploads are bounded. Existing bookings, confirmation/dispute/release rules, shared account identity and overall rating remain intact. Web and native screens reuse the existing job pages.

[Implementation, 70 PostgreSQL cases and Chrome component evidence](SECURE_COMPLETION_VERIFICATION.md). Actual authenticated private-storage and physical-device acceptance remains open, so #1052 stays 4/7 and weighted acceptance stays **47.95% / 52.05% remaining**. No production deployment, migration, live payment activation or store release.

Inspection address-specific quotations now verify the property before reservation, without adding a transport leg or changing the fixed package price. Targeted address/routing/catalogue checks: 99 passed; PostgreSQL marketplace checks: 70 passed. See the inspection continuation in [routing evidence](ROUTING_ADDRESS_VERIFICATION.md). Actual configured Google/network acceptance remains outstanding.


### 3 December — network expiry verification

Inspection-address head bd6773e34f91b12ae666d82f94325a209707e85a passed all ten GitHub workflows. The next opt-in expiry test passed with actual Stripe sandbox Checkout, canonical API retrieval and CLI-forwarded signed HTTP delivery. Capacity released once; duplicate delivery was unchanged; altered payload was rejected; immutable money and quotation were preserved. [Scoped evidence](DIRECT_BOOKING_FAILURE_RECONCILIATION.md).

No additional acceptance criterion is credited: 47.95% verified weighted component acceptance remains. Secure completion still needs authenticated private-storage and physical-device journeys; routing, broader payment/commercial and release gates remain open. No production deployment or live-payment activation.


### 3 December — refund settlement and main-branch preservation

The existing development branch now includes main commit 22bbf6ec (#1065), preserving the Personal dashboard and menu corrections. The single knowledge-fingerprint conflict retained both the completion evidence source and updated dashboard catalogue; 45 dashboard/navigation regressions passed.

Three additional actual Stripe sandbox application-service refund cases passed: full held refund, partial held refund, and partial refund after a source-linked provider transfer with proportional reversal. Original quotations/agreements remain unchanged, duplicate resolutions do not create further refunds, and canonical Stripe objects confirm the amounts. Paid-state setup and local eligibility are synthetic; browser/admin authorization, chargebacks, refund-webhook recovery, bank payouts and commercial terms remain unverified. [Scoped evidence](DIRECT_BOOKING_FAILURE_RECONCILIATION.md).

Weighted acceptance remains **47.95% credited / 52.05% remaining**. The next authenticated completion/storage test requires the existing Supabase account sign-in; physical-device testing requires an attached authorised device. No production migration, marketplace activation or store release was performed.


### 3 December — Android emulator and readability continuation

The existing Android build 142 and authorised accounts were exercised on the connected BlueStacks emulator. Current native source also bundled and signed in through separate Expo Go with production writes guarded. The Personal view and compact dashboard were visible. An isolated actual-native completion-panel fixture exercised Android file selection, input/selection, code expiry, completion display and failure/oversize handling.

The director identified unreadable text in the first fixture's mismatched background. Corrected the host and component surfaces, enlarged completion text, strengthened input outlines, preserved readable disabled labels, and fixed touch targets/focused-input tap handling. Light/dark and 130% text/390 dp component-layout screenshots were visually checked. Eight rendered readability regressions were added to existing mobile CI; 32 targeted native tests and native TypeScript passed. [Scope, reproduction and evidence](ANDROID_EMULATOR_VERIFICATION.md).

This is emulator/component evidence with synthetic completion API responses, not authenticated private storage, physical-device or store-release acceptance. No production deployment or live payment activation. Weighted acceptance remains **47.95% credited / 52.05% remaining**.

## 3 December continuation: Android recheck and Checkout recovery

Completed the interrupted light-mode Android fixture/status-bar recheck at 130% text; provider and disabled customer controls are readable. Saved screenshots and hashes are in ANDROID_EMULATOR_VERIFICATION.md. Restored the emulator's original font scale and removed owned test connections.

Implemented bounded recovery of a missing initial sandbox Checkout reference after a lost response or local write failure. One verified canonical session can be reattached without another creation; ambiguous or conflicting states retain the reservation. A paid redirect also requires a persisted local paid state. Added 24 discovery cases, 11 PostgreSQL recovery cases and four paid-state cases; affected runs and full-CI references are recorded in DIRECT_BOOKING_FAILURE_RECONCILIATION.md and PR #1061. External responses in these new cases are simulated.

No production deployment/migration, store release, live payment activation or change to immutable prices/accounts/ratings. Weighted component acceptance remains 47.95%; the compound native/storage/payment/commercial criteria stay open.

## Real private completion storage — 3 December

Four category-specific network cases passed through the actual local HTTP controllers/guards and real private Supabase storage, using actual authorised provider/customer bearer logins and synthetic staff sessions. Tests cover PNG/PDF upload/download, public/unsigned/tampered/expired preview denial, multipart limits, staff permissions, code/proof completion and unchanged held payment. Cleanup of eight final-run test files was verified. [Evidence and exact limits](PRIVATE_STORAGE_VERIFICATION.md). The Supabase sign-in/storage credential blocker is resolved. Browser/native integration, real staff sign-in, physical devices and combined policy-1 Stripe lifecycle remain unaccepted. Weighted acceptance stays 47.95%; no production release.

## 3 December: solid dashboard defaults and completion request safety

Applied the director's reference colours to existing dashboard cards: burgundy Sell, blue Buy, purple Business/Account and teal Services, with readable white text in light and dark modes. Saved customer choices remain authoritative. Corrected native editor contrast and added personal-native colour controls. Also fixed completion-panel duplicate taps, out-of-order replies, stale code/input and native file-picker/account-switch races on existing web/native pages.

The final affected regression run passed 84 tests; web/native TypeScript and generated catalogue checks passed. Actual Chrome component checks cover light/dark at four widths; native rendered-component contrast checks cover editing and busy states. [Evidence and limits](DASHBOARD_COLOURS_AND_COMPLETION_UI_VERIFICATION.md). These do not complete the authenticated UI, actual staff, physical-device or combined policy-1 payment acceptance gates. Weighted acceptance remains **47.95% credited / 52.05% remaining**; #1052 remains 4/7 and #1053 remains uncredited. No production deployment or store release.

## 3 December: authenticated policy-1 UI and refund recovery

Four combined authenticated browser journeys now pass the newer policy-1 lifecycle: actual hosted sandbox Checkout, signed HTTP payment webhook, real private PNG/PDF upload and exact-byte previews, customer-only code, immutable proof, customer confirmation and exactly one source-linked transfer. A fifth delivery case adds actual Android provider login/start/file-picker uploads/code/completion and customer login/evidence/confirmation. Its booking, Checkout and customer code generation remain browser steps. The full native app uses Expo Go on the emulator; physical devices and store binaries remain unverified. The requested solid dashboard defaults were visually checked in actual native light/dark views.

Real full/partial refund-webhook recovery also passed after fixing a late-write settlement race exposed by the network test. Two deterministic PostgreSQL race regressions protect the finalized payment row. Ten owned private test objects were removed, and preserved historical database hashes matched. [Evidence, counts, synthetic setup and remaining limits](POLICY1_AUTHENTICATED_JOURNEYS.md).

This supersedes earlier statements that the combined policy-1 browser journey and all authenticated native completion interaction were still untested. Actual staff-account permission journeys, full native booking/Checkout-return/code generation, all native categories, physical devices, real road routing and the compound commercial/payment/release gates remain open. #1052 remains **4/7**, #1053 remains uncredited; weighted component acceptance stays **47.95% / 52.05% remaining**. No production deployment, live payment activation or store release occurred.

## 3 December: shared journey price comparison

The existing web marketplace now compares server-calculated totals for the same journey across eligible published providers, globally sorts prices before pagination, shows inspection package scopes, and carries chosen inputs into the existing shared-profile quotation flow. Comparison creates no quotation, reservation or payment. Current publication/eligibility is rechecked after routing. Light/dark Chrome checks caught and corrected action-button contrast; final measured text contrast is at least 5.80:1 across four widths.

[Implementation, PostgreSQL and UI evidence](SHARED_JOURNEY_COMPARISON_VERIFICATION.md). Road responses/test eligibility and the browser API fixture are synthetic; real road-network, authenticated end-to-end comparison and native comparison acceptance remain open. The compound #1050 criterion is not yet closed. Weighted acceptance remains **47.95% complete / 52.05% remaining**. No production deployment, activation, migration or store release.


## Native direct-booking controls — 3 December continuation

Existing draft #1061 now includes native provider confirmation/decline, unpaid customer cancellation and explicitly sandbox-only Checkout on the existing job screens. Historical quote jobs remain supported, while direct jobs hide legacy quote/reopening/change-request instructions. Read/confirmation/Checkout lifetime guards and same-job refresh recovery are tested. Actual Android light/dark and 130% text screenshots passed scoped fixture checks. See [implementation, tests and acceptance limits](NATIVE_DIRECT_BOOKING_VERIFICATION.md). This does not complete authenticated native comparison/calculation/booking/Checkout acceptance or the staff/physical-device gates. **47.95% complete / 52.05% remaining; #1052 4/7; #1053 uncredited.** No production/store activation.


## 3 December: authenticated native discovery-to-booking

The existing native Services screen now supports all four categories through discovery, shared-journey price comparison, canonical business profile, postcode/full-address quotation, availability, capacity hold and direct booking. One shared account rating and profile are reused. The separate native marketplace flag defaults off; legacy routes remain preserved until coordinated cutover.

Four actual authenticated Android component journeys passed real Supabase sign-in, application bearer authorization, Nest HTTP controllers and local PostgreSQL transactions. Each saved an address-specific policy-1 booking at the exact quoted price, awaiting provider confirmation with no payment record. Shared capacity correctly blocked a third transport booking on the occupied date; recovery succeeded on a different date. Routes, eligibility and addresses were synthetic. The separate Expo Go host used actual components with a small login/HTTP adapter; full application navigation, Checkout/completion continuity, physical devices and store binaries are not claimed.

Final local validation: 182 related rendered/navigation tests, five host isolation guards, native TypeScript, backend build, shared-contract parity and 118 knowledge fingerprints passed. Light/dark emulator checks at 130% text passed, with a 390 dp content column and controls at least 48 dp in the measured picker/review surfaces. [Detailed scope, evidence and reproduction](NATIVE_MARKETPLACE_BOOKING_VERIFICATION.md).

This supersedes statements that native comparison/calculation/booking had no authenticated category evidence. The broader compound gates remain open: **47.95% verified weighted acceptance / 52.05% remaining; #1052 4/7; #1053 uncredited.** No production deployment, migration, live-payment activation or store release.


## 3 December: genuine provider statistics acceptance

Completed the remaining statistics component in #1048. Web/native provider cards now display one account-wide count of completed paid service jobs using recorded job/payment facts, alongside the existing overall account rating. Sandbox/unknown payment modes, incomplete/cancelled/self-customer jobs, mismatched payment ownership/prices, refunds and disputes are excluded. A multi-vehicle job counts once; missing/invalid API values show unavailable rather than fabricated zero.

A read-only production check found 10 job rows, zero payment rows and zero qualifying jobs; the authorised provider's canonical review aggregate has no reviews. No production write or configuration change was made. Positive count/exclusion tests use explicit synthetic local records. Local verification: 79 catalogue/comparison tests, 86 marketplace PostgreSQL tests (11 external skipped), 40 web/native rendered tests, backend/web/native TypeScript, shared-contract parity and 118 knowledge fingerprints passed. Overlapping totals are not added.

[Definition, source evidence and limitations](GENUINE_PROVIDER_STATISTICS_VERIFICATION.md). Marketplace/storefront moves from 5/6 to 6/6, adding 15/6 = 2.50 weighted points. **Verified component acceptance: 50.45%; remaining: 49.55%.** All other compound gates are unchanged: #1052 4/7; #1053 uncredited. No production deployment, migration, live-payment activation or store release. Google Cloud owner re-verification remains pending for the separate real-routing dependency.

## 3 December actual Google road-routing checkpoint

The current Routes API adapter passed four actual network cases: postcode driving route, full-property driving route, inspection property verification and wrong-postcode rejection. A one-metre discrepancy observed between the route and its single leg was corrected without changing the authoritative price input; 161 focused tests and backend TypeScript passed. Google confirmed 27 bounded calls across diagnosis and final runs. The restricted temporary key was deleted and the two newly enabled APIs restored disabled; production configuration and historical data were untouched.

The existing real-road-routing criterion in #1049 now passes (3/6): +10/6 weighted points. **52.12% verified component acceptance / 47.88% remaining**. No extra credit for caching/commercial terms, full application road/address quotations, native/staff/physical-device or payment/release gates. [Evidence and precise limits](CURRENT_ROUTES_NETWORK_VERIFICATION.md).


## Indexed postcode coverage candidate search

Continuation from `f280bca6` in draft #1061: collection/destination postcode coverage, vehicle matching and the relevant business service switch now filter database candidates before the 500-offering safety cap. An additive GIN configuration index supports these predicates; no production migration was applied.

Actual disposable PostgreSQL acceptance includes 532 synthetic providers, all 26 local matching offers across pages, global comparison ordering, exact B/BA/GIR boundaries and a 6,000-revision index plan. The large fixtures were rolled back; no real routing/payment request occurred. [Verification and scope](INDEXED_COVERAGE_VERIFICATION.md).

**52.12% verified / 47.88% remaining**, unchanged. This is a completed search correction and postcode-index implementation, not full radius/region/spatial-index acceptance. No partial compound gate earns extra credit; #1049 stays 3/6. No production deployment, migration, live activation or store release.


## 4 December: reuse retail location for geographical provider discovery

The existing web/native retail LocationContext uses Postcodes.io, and the existing backend distance helper is reusable. Provider discovery now supports postcode/current/saved location, 5–100 mile radius, nearest-first, region and county/council-area matching. Geographical restrictions survive pagination and price comparison; discovery never replaces road mileage or booking eligibility.

129 focused backend tests, 89 local PostgreSQL tests (11 external skipped), an actual public Postcodes.io network case and 220 rendered/component regressions passed. Chrome light/dark and Android light/enlarged dark component evidence is saved. [Implementation, evidence and limitations](RETAIL_GEOGRAPHY_DISCOVERY_VERIFICATION.md).

**52.12% verified / 47.88% remaining**, unchanged. GB discovery is implemented and tested; Northern Ireland commercial data, operational-base coverage, full spatial indexing/scale and retention/cost acceptance remain open. The new flags default off, no partial compound gate is credited, and production/store activation remains disabled.


## Indexed discovery checkpoint — 4 December 2026

The optional database path now narrows radius/region/county candidates before the 500-match guard. Existing retail bounds/haversine and Postcodes.io are reused in a private shared-profile cache, with source-change/expiry guards and explicitly bounded refresh. No new profile, rating, KYC or operating-depot authority was created.

139 focused tests passed. The final real PostgreSQL/public-network run passed 92 tests with 11 unrelated external cases skipped: 532-provider catalogue continuity, 6,000-location unforced index plans, stale/missing/address-race rejection, privacy/RLS, and an actual B19 1ES lookup stored and queried only in a rolled-back QA transaction. Backend TypeScript, Prisma validation and 118 reviewed knowledge fingerprints passed. See [evidence and operating limits](INDEXED_DISCOVERY_VERIFICATION.md).

The **geo indexes** criterion is now accepted: #1049 **4/6**, adding 10/6 weighted points using unrounded fractions. **53.79% verified component acceptance / 46.21% remaining**. Full geographical scope/operating-base coverage and routing retention/cost gates remain open. #1052 remains 4/7 and #1053 uncredited. Flags default off; no production deployment/migration, live activation or store release.


## Capability application safety checkpoint — 4 December 2026

Both existing provider-application paths now share a conditional state/version transition. Suspended services cannot self-reactivate, simultaneous applications retain one capability, and stale reapplication requests cannot overwrite concurrent administrator decisions. Legitimate reapplication clears service-verification expiry while retaining the same account, shared business and core KYC. No new identity or automatic approval is introduced.

93 focused tests and 97 actual PostgreSQL tests passed (12 external skipped), including six new concurrency/preservation cases. Backend TypeScript and 118 reviewed knowledge fingerprints passed. [Evidence and exact scope](CAPABILITY_APPLICATION_VERIFICATION.md). Notifications were replaced in tests; no real messages or production writes occurred.

Full authenticated browser/native capability onboarding and real staff/device acceptance remain open. #1051 stays 6/7 and weighted acceptance remains **53.79% verified / 46.21% remaining**. No deployment, migration, live activation or store release.


## 4 December: actual account authentication for capability/staff HTTP acceptance

Three HTTP scenarios passed with two distinct existing Supabase sign-ins, real application bearer verification, Nest controllers/guards/workspace middleware/DTO validation and disposable PostgreSQL. They verify capability ownership/shared identity, staff action permissions and employer scope, pending/suspended and disallowed-category denial, audit identity, immediate permission/membership revocation, and the existing unsigned-agreement guard. All scenario writes rolled back; temporary login sessions signed out locally. No external messages, money or production changes.

The same scenarios run with synthetic sessions in ordinary PostgreSQL CI. [Evidence and precise limits](AUTHENTICATED_TEAM_HTTP_VERIFICATION.md). Real account authentication is now established for this staff HTTP scope; business membership/permissions/job states remain local synthetic fixtures. Browser/native staff onboarding/completion and physical-device journeys remain open. #1051 stays 6/7, #1052 4/7, #1053 uncredited: **53.79% verified / 46.21% remaining**. No production/store release or marketplace activation.

The associated staff-access panel now has theme-aware status/errors, readable disabled controls with prerequisites, larger labels, wrapped headers and 48 px controls. Historical quote permissions are explicitly labelled Legacy quotes. Twelve actual Chrome component-state checks passed light/dark at 320/390/1440 px, including 130% text at 320 px: minimum sampled text contrast 5.28:1, no faded text, undersized controls or horizontal overflow. Four screenshots are retained. Web TypeScript and four existing dashboard guards passed. These visual fixtures do not replace authenticated interactive or physical-device acceptance; the percentage is unchanged.


## 4 December: team onboarding request lifecycle

The existing web/native team screens now prevent immediate duplicate applications/saves, reject stale refreshes and malformed/mismatched responses, and require a fresh read after an unverified write. Native blur/unmount invalidates pending UI updates. Historical quote permissions remain explicitly labelled Legacy quotes, with accessible native control states and 48 dp row/save heights.

All 238 current dashboard/service rendered regressions passed, including 18 new lifecycle/contract tests. Web/native TypeScript and 118 reviewed knowledge fingerprints passed. [Verification and limits](TEAM_REQUEST_LIFECYCLE_VERIFICATION.md). This synthetic rendered interaction run does not replace authenticated browser/native or physical-device journeys. **53.79% verified / 46.21% remaining**, unchanged; #1051 6/7, #1052 4/7, #1053 uncredited. No production deployment, migration, live activation or store release.


## 4 December: actual authenticated browser team setup

Two existing authorised Supabase accounts exercised the actual web team component against Nest authentication/guards/controllers and disposable PostgreSQL. The owner submitted delivery and inspection applications, saved precise staff permissions and verified them after refresh. The staff projection was denied owner-only setup. Both applications stayed pending; one shared profile and unchanged core KYC were independently verified.

The denied-read journey exposed misleading default capability/Connect labels. The panel now shows only error/Refresh when authoritative team data is unavailable. A second authenticated run verified that correction, with actual light/dark 390 px evidence. Both transactions rolled back and all five temporary sign-in sessions were signed out locally. Seven host isolation guards and 462 rendered regressions passed; overlapping totals are not added. [Evidence and precise limits](AUTHENTICATED_TEAM_BROWSER_VERIFICATION.md).

These are real browser component-to-HTTP journeys with synthetic local membership/KYC and an isolated login adapter. Full capability approval, native/staff job journeys, physical devices and commercial/release acceptance remain open. **53.79% verified / 46.21% remaining**, unchanged; #1051 6/7, #1052 4/7, #1053 uncredited. No production/store release or live activation.

## 4 December authenticated native team continuation

Actual owner/staff Supabase sign-in now covers the native Team component, real staff-list and TradeXchange controllers, pending applications, permission save/refresh and owner-only access denial. The emulator exposed a false empty-team state after a denied read; the correction was verified in dark mode at 130% text. Light/dark screenshots, HTTP/SQL results, source manifests and cleanup evidence are retained. 467 native-directory regression tests, 13 browser/native isolated-host guards, native TypeScript, backend build and 118 knowledge fingerprints passed; subsets overlap. Both disposable transactions rolled back and six temporary sessions were signed out locally. [Evidence and limits](AUTHENTICATED_TEAM_NATIVE_VERIFICATION.md).

Complete capability activation, full authenticated app navigation/job completion and physical-device acceptance remain open. **53.79% credited / 46.21% remaining; #1051 6/7, #1052 4/7, #1053 uncredited.** No production deployment, migration, live payment activation or store release.


## 4 December: capability evidence approval safeguards

[Capability evidence verification](CAPABILITY_EVIDENCE_VERIFICATION.md) records future/invalid-date rejection, pending advance renewals, stale-review rollback and the missing Public Liability constraint correction. Final local backend regression: 2,956 passed / 269 skipped; separate PostgreSQL: 9 passed. All database fixtures and DDL rolled back. Migration is development-only and not applied to production. This is synthetic metadata/service acceptance, not complete authenticated activation. **53.79% verified / 46.21% remaining; #1051 stays 6/7.**


## 4 December: displayed evidence review versions

The existing admin review screen now sends the displayed certificate revision and cannot silently restore an obsolete expiry. [Evidence](CAPABILITY_EVIDENCE_VERIFICATION.md) records the two reproduced PostgreSQL failures and correction, 11 passing database cases, 2,974 backend passes / 271 skipped and 471 rendered regression passes (overlapping subsets not added). Complete authenticated document activation remains open. **53.79% verified / 46.21% remaining; #1051 stays 6/7.** No production/store release or live payment activation.


## Authenticated browser capability documents — 4 December 2026

Actual provider, administrator and unrelated-user sign-ins exercised the existing upload/review screens, real bearer-authenticated Nest controllers, private Supabase PNG/PDF storage and rollback-only PostgreSQL. Three documents were uploaded and reviewed; signed browser downloads matched exact bytes. The provider saw approved/current evidence after signing in again. Unrelated reads/admin reads/uploads returned 403; anonymous reads returned 401. Both capabilities remained PENDING with payout readiness incomplete. Shared provider identity/core KYC stayed unchanged.

Browser checks exposed and corrected light/dark status/action contrast and small evidence actions. Final 320 px/130%, 390 px and 1440 px checks passed both themes; minimum sampled contrast 5.29:1 and document actions at least 48 px. Six host rejection guards and eleven existing rendered interaction cases passed; web TypeScript and source CSS/bundle builds passed. The two runs removed their six owned objects, rolled back both transactions and locally signed out their twelve temporary sessions. No production account/profile/schema/configuration/payment or release change.

This closes the real browser upload/document-review subtask, not full capability activation, normal app navigation or native/physical-device acceptance. **53.79% verified / 46.21% remaining**; #1051 6/7, #1052 4/7, #1053 uncredited. [Evidence and exact limits](AUTHENTICATED_CAPABILITY_DOCUMENTS_BROWSER_VERIFICATION.md).


## Authenticated native capability documents — 4 December 2026

Actual Android picker uploads now cover delivery Motor Trade, delivery Public Liability and inspection Public Liability. Real administrator sign-in/review and signed exact-byte downloads were followed by approved/current native displays. Actual unrelated native access was denied; separate outsider read/admin/upload probes returned 403 and anonymous reads 401. The same shared profile and core KYC were preserved; both capabilities stayed PENDING because payout readiness remained incomplete.

Emulator checks corrected inputs below 48 dp, clipped date hints and faded disabled upload text. Final light and dark/130% forms passed visual inspection with measured controls. Three private test objects, three picker-cache copies and two owned Downloads files were removed; the local transaction rolled back and eight temporary login sessions signed out locally. Original app identity, font scale 1.0 and no owned reverse/Metro connections were verified. [Evidence and exact limits](AUTHENTICATED_CAPABILITY_DOCUMENTS_NATIVE_VERIFICATION.md).

This verifies the native document subtask, not complete activation, normal application navigation or physical devices. **53.79% verified / 46.21% remaining; #1051 6/7, #1052 4/7, #1053 uncredited.** No production configuration/deployment/migration, live activation or store release.

## Bank-dispute replay and concurrency — 4 December

Four reproduced PostgreSQL defects are corrected: duplicate audit/alert writes, duplicate won events reopening a locally resolved job, delayed canonical responses overwriting newer bank state, and loss of the customer's dispute explanation. The handler now locks the job, refreshes canonical Stripe state with a bounded request, checks identity and skips unchanged status. Ten database cases passed, including a real two-connection row-lock check; 203 focused services/payment unit tests and backend TypeScript passed.

Two actual Stripe sandbox API cases also passed (won/lost). Real events were retrieved, locally signed and posted through the actual Nest payment controller and reconciliation services. Duplicate/stale delivery preserved records, altered bytes returned 400, original allocations and customer reasons were retained, and no provider transfer was created. Windows application control blocked the existing CLI, so these cases do not claim Stripe-origin webhook delivery. Local fixtures were removed; tagged non-live Stripe histories are retained as test evidence.

[Verification, evidence and remaining limits](BANK_DISPUTE_RECONCILIATION_VERIFICATION.md). #1053 remains open and uncredited; **53.79% verified / 46.21% remaining**. Full chargeback handling, post-transfer recovery, payouts and commercial/VAT/fee approval remain outstanding. No production deployment, migration, account change, live activation or store release. Exact-head CI is recorded in existing PR #1061.


## 4 December: preserve newer final capability decisions

Resumed existing draft #1061 from `eb47cb69f0ae7142474e2e6a5b3cecb6010efd0e`. Six PostgreSQL interleavings reproduced an in-flight approval overwriting a newer suspension/rejection/pending review during payout verification. The final write now atomically checks the original status/version and returns a reload conflict before any approval notification when the application changed. Two positive activation controls and all previous evidence cases passed: 19 database tests. [Evidence and precise limits](CAPABILITY_EVIDENCE_VERIFICATION.md).

No compound gate receives additional credit: **53.79% verified component acceptance / 46.21% remaining**. Complete activation, normal app/native continuity, advanced pricing/geography, full payment reconciliation/commercial decisions and release remain open. The connected Android emulator is available; this backend-only correction does not establish another native UI acceptance. Production bookings/payments and store release remain disabled.

Android continuation follows the director's instruction to use the laptop emulator without requiring a physical phone. Lack of an attached Android handset is an evidence limitation, not a reason to stop emulator testing. Complete normal-app journeys on that emulator remain required; earlier component-only evidence does not establish them. iOS/Windows/store acceptance remains separately scoped.


## 4 December: integrated authenticated capability activation

Both delivery and inspection now pass the real-authenticated source-UI journey from add-service, declarations, coverage and private documents through administrator approval and actual Stripe sandbox readiness. Both ended APPROVED / VERIFIED with bounded expiry. Android displayed approved/current insurance for both services. Same-ID repeat application, one shared profile and unchanged paid core KYC were verified. Owner/outsider/anonymous administrator writes were denied; incomplete insurance blocked final approval despite ready payouts.

Three owned storage objects were removed, four successful temporary sessions signed out, the local transaction rolled back, and its pre-existing sandbox account link restored. Business/paid KYC eligibility is synthetic; navigation/login adapters are isolated. No production provider activation, new Stripe account, money movement, deployment or store release occurred. Approval notices now direct providers to shared service settings without obsolete quoting language.

[Evidence, reproducible host and precise boundaries](AUTHENTICATED_CAPABILITY_ACTIVATION_VERIFICATION.md). #1051 is now 7/7 scored components: **55.21% verified / 44.79% remaining** using unrounded weights. Full app/emulator continuity, other geography/pricing/booking/payment/commercial gates and release remain open. Additional dashboard addendum requirements remain separately tracked.


## 4 December — website selected-vehicle handoff

The gated delivery/inspection entry pages now preserve the selected vehicle through browse/compare, provider quotation, address confirmation, capacity and direct booking. Four actual-component Chrome journeys and nine layout cases passed using synthetic in-memory APIs; 271 dashboard/service tests passed. [Evidence and limits](WEB_VEHICLE_HANDOFF_VERIFICATION.md).

Purchase-specific ArrangeDelivery/ArrangeInspection routes require source-aware server validation before redirect. NAV-241/NAV-242 are corrected in the inventory to identify new-job creation/recovery, while preserving existing job details. In particular, generic listingId linkage does not establish sourceAuctionId or auction inspection/refusal eligibility. Full authenticated/native handoff and saved-provider/review scope remain open. #1054 stays 1/4; **55.21% component acceptance / 44.79% remaining**. No production, payment, store or merge action.


## 4 December: purchase-linked service handoff

The source-aware server check, gated website purchase actions, native purchase-detail delivery and auction inspection now preserve auction/accepted-offer identity through direct booking. Existing requests reopen, ownership and eligibility are rechecked, and source-changing retries fail closed. 296 dashboard/service tests, 36 purchase/legacy backend unit cases, three Chrome purchase journeys and existing-request recovery passed with the documented synthetic boundaries. [Evidence and outstanding scope](PURCHASE_SERVICE_HANDOFF_VERIFICATION.md). Exact-head database CI is recorded on PR #1061.

Delegated staff purchases, native accepted-offer provider entry before Sale, full authenticated installed-app continuity and actual completion/refusal/cancellation remain open. #1054 is still 1/4; **55.21% verified / 44.79% remaining**. No production, live payment, store or main-merge action.


## 4 December: native accepted offers and emergency service switches

Accepted retail offers now enter independent-provider comparison before a Sale record exists, retaining their validated source through booking. New marketplace holds/conversion respect the existing delivery/inspection pause switches, while existing-job recovery and cancellation remain available. 308 dashboard/service and 84 focused backend cases passed. Android emulator completed the source-aware journey at 390 dp and 130% text using actual components with synthetic API/auth/navigation; light entry was also inspected. [Evidence, staff access audit and remaining scope](ACCEPTED_OFFER_NATIVE_VERIFICATION.md).

No extra compound credit: **55.21% verified / 44.79% remaining; #1054 remains 1/4**. Delegated customer permissions need coherent quote/hold/job/payment/audit access; existing provider permissions do not establish that authority. Full authenticated normal-app acceptance and release remain open. No production switches, live money, store identities or accounts changed.


## 5 December — 60% milestone

The same weights now credit two complete #1054 component items: historical retention/backward app compatibility and the read-only store-status inventory. #1054 moves from 1/4 to 3/4. Calculation: 55.2142857143 + 2 × (10/4) = **60.2142857143%**, displayed **60.21% verified / 39.79% remaining**. No reweighting or partial compound credit. The Personal-purchase privacy fix is necessary supporting work and receives no separate added percentage.

[History/app compatibility evidence](HISTORY_APP_COMPATIBILITY_VERIFICATION.md): real authenticated-session HTTP against rolled-back PostgreSQL records preserves seven legacy states, old response contracts, immutable history and owner access. Android's existing installed app retains identity/session and provider/dealer/Personal navigation. These independent checks do not claim the installed production APK ran against the draft backend or that the complete new native journey passed.

[Store-status inventory](STORE_STATUS_CHECK_2026-12-05.md): Google Play and Microsoft public UK listings are available; refreshed Google publishing overview reports 3 December publication. Apple's UK listing is unavailable; its current review/build status and Microsoft's pending developer submissions remain unconfirmed behind sign-in. The status inventory is complete with those explicit release blockers; no Apple approval or marketplace release is credited. Recheck immediately before release.

[Privacy correction](STAFF_PURCHASE_PRIVACY_VERIFICATION.md): server-authored immutable quotation scope prevents business grants exposing Personal or unclassified historical purchases, including chat. Staff execution stays default off; no historical ownership backfill or rewriting.

Source `4bc515473` passed 3,065 backend tests and 349 PostgreSQL checks (331 + 18), with 373 gated backend cases and 12 external database cases skipped. All 13 checked tables restored with matching rows/checksums/RLS. Exact workflow evidence is in the companion report. No main merge, production migration/deployment, store release or live booking/payment activation. Full new staff/native journeys, physical devices, routing/pricing, commercial/payment and controlled cutover gates remain open.


## 5 December: staff source privacy, automatic adjustments and shared routing limit

Closed newly found delegated personal-vehicle source access in both marketplace and legacy auction-service entry points. Standalone explicitly granted business purchases and existing business-scoped recovery remain intact. New service conversations now subscribe already-connected authorised staff with fresh per-socket workspace checks. Actual local HTTP/PostgreSQL and loopback Socket.IO tests cover grants, isolation, revocation and retries.

Added explicit provider-owned applicability for the supported automatic charge/discount subset, a shared comparison/quotation selector and per-offer price-failure isolation. Existing hourly, base-leg, non-running and verified operating-radius requirements remain separate. A shared Redis request ceiling blocks potentially billable road calls when unconfigured, exhausted or unavailable; it does not establish actual cost or data-retention rights.

[Implementation and scoped verification](STAFF_PRICING_ROUTING_VERIFICATION_2026-12-05.md) and [remaining acceptance map](REMAINING_ACCEPTANCE_2026-12-05.md) record the exact boundaries. No additional compound criterion is complete: **60.21% verified weighted component acceptance / 39.79% remains**. The approved laptop Android emulator is the Android test environment; normal-app, signed-build, commercial and release evidence remain required. No production migration, deployment, store release or marketplace/payment activation.


## 5 December: original-scope deterministic-pricing acceptance

The first [#1050 acceptance item](https://github.com/carmaziums/carmazium/issues/1050) explicitly requires fixed/per-mile/tiered prices, minimums, supplements/discounts, route-leg deduplication, explicit VAT and exact 9%/91% penny allocation. The director scope in [#1046](https://github.com/carmaziums/carmazium/issues/1046), including its existing comments, adds no hourly-billing requirement to that item. The early hourly arithmetic primitive is not a reason to withhold this completed P0 criterion; billable duration/rounding/overrun policy remains an optional, unscored future direction.

| Named requirement | Verified evidence |
| --- | --- |
| Fixed, per-mile, tiered/banded prices and minimums | `backend/src/services/marketplace-pricing.spec.ts` exercises the director's £1.25/mile and £50 minimum examples, separate base charges, incremental tiers and whole-journey bands. |
| Explicit supplements/discounts and VAT | The same suite checks included/excluded minimum charges, before/after-minimum discounts and NONE/INCLUSIVE/EXCLUSIVE tax treatment. [Adjustment-editor evidence](ADJUSTMENT_EDITOR_VERIFICATION.md) additionally exercises backend totals £144.00 and £134.99, with explicit owner controls on web/native. |
| Route versus billable miles; deduplication; integrated arithmetic | [Base-leg consumer verification](BASE_LEG_PRICING_VERIFICATION.md): 172 focused unit tests across four suites and 22 real PostgreSQL cases. All 500 candidates are priced before global pagination; shared-base route work is deduplicated without charging another offer's selected leg. Comparison/property quotation parity includes 80 aggregate miles, a £7 base, £140 minimum, £10 included supplement and automatic 10% discount, producing exact tiered/banded totals £126.00/£159.30. PostgreSQL verifies publication, private immutable persistence, admission authority and accepted-booking continuity. Routing remains synthetic in these tests. |
| Exact penny allocation | `marketplace-pricing.spec.ts` verifies £200 gives £18 platform/£182 provider, and exact conservation/half-up fee rounding across 10,002 boundary amounts. Provider VAT tests retain the agreed gross allocation. This accepts arithmetic, not live fees, VAT registration or commercial terms. |
| Usable explicit provider configuration | [Leg-editor verification](BASE_LEG_EDITOR_VERIFICATION.md), checkpoint `c1c6505e23aa8d7b8bd50113cae28c93e1cc5e98`: 61 web/shared and 55 native rendered tests, all seven nonempty leg subsets across three mileage models, preserved unrelated settings, explicit choices and actual Chrome interactions. The existing pricing/condition checkpoint `54c0e47f4e66f09b8213e41b274abdfad1ebc258` passed all 13 CI workflows. Component renders are not authenticated persistence or signed-device evidence. |

These counts overlap other suites and are not added. Source inspection and independent review found no remaining defect in the named supported pricing contract. #1050 moves from 3/5 to **4/5** under the established component-evidence standard. Calculation: 60.2142857143 + (15/5) = **63.2142857143%**, displayed **63.21% verified / 36.79% remaining**. No weights, denominator or historical dated score changed.

The issue checkboxes are reconciled with the register: #1047 items 2/3/5, #1050 items 1/2/3/4, and #1055 items 1/5. #1047's complete role audit/click measurement, #1050 universal comparison and all other open criteria remain open. The procedural lines in #1049/#1055 remain unweighted, and #1051's later separate customization checklist is unchanged.

Real-route/provider eligibility, normal-app owner persistence, signed-binary and complete pricing-to-payment continuity still require their own evidence. This reconciliation does not approve production publication, routing retention/cost terms, live payments, commercial allocation, deployment or cutover. Earlier dated paragraphs retain their historical 60.21% and prior values.

## 16 December 2026 | Integrated failure and concurrency checks

[Issue 1055](https://github.com/carmaziums/carmazium/issues/1055) item 2 now has component evidence. This supersedes only the integrated failure row of [remaining acceptance](REMAINING_ACCEPTANCE_2026-12-05.md). Items 1, 2 and 5 give 3/6. The original weighting adds 10/6 to 63.2142857143 for **64.88% verified and 35.12% remaining**. Device journeys and release checks remain separate.

At [0e830c864](https://github.com/carmaziums/carmazium/commit/0e830c864364633d7452adc86aa520b939220c95) the [disposable PostgreSQL job](https://github.com/carmaziums/carmazium/actions/runs/49836792319/job/153559278808) passed the marketplace offerings suite in a group with 438 passes and 16 skips. No credit is based on skipped network cases. The unfiltered integration suite includes these ordinary cases in backend/src/services/marketplace-offerings.integration.spec.ts.

- Signed session requests through Nest and the dealer workspace check owner BOOK and PAY grants. The routing outage case covers revocation during address lookup, a stale price and simultaneous hold retries. See also [capacity evidence](CAPACITY_HOLD_VERIFICATION.md).
- A simulated Stripe session creation succeeds before its response is lost. HTTP 503 preserves the pending payment. The owner removes PAY and the retry returns 403 without another session search. Restoring PAY permits concurrent retries with the same payment ID, customer, amount and session. One creation call is allowed.
- [Rendered checks 462 and 463](https://github.com/carmaziums/carmazium/actions/runs/49836792229/job/153559279932) verify that the web panel clears stale controls after a failed status read, recovers on refresh and ignores a late redirect after switching jobs. They use mocked transport. The HTTP scenarios use real PostgreSQL, synthetic users and signed test sessions, synthetic routing and a simulated Stripe client. See [hosted sandbox](HOSTED_CHECKOUT_VERIFICATION.md) and [refund recovery](POST_TRANSFER_REFUND_RECOVERY_VERIFICATION.md) for separate external evidence.

The first run also flagged the changed knowledge fingerprint and the Play-only Android plugin in QA preparation. Both are tracked separately from the passing component jobs. No signed-device acceptance, live funds, provider approval or release is implied.

### Read-only Stripe sandbox follow-up

On 16 December the authenticated Mazium sandbox Dashboard showed these 5 December synthetic Pulse Cars cases from scripts/qa/tradexchange-recheck-sandbox.mjs. Amounts in GBP.

| Case | Principal | Processing | Dispute fees after credits | Dashboard net |
| --- | ---: | ---: | ---: | ---: |
| Two refunds of 40 and 60 | 100 refunded in full | 3.35 | 0 | -3.35 |
| Lost dispute | 100 withdrawn | 3.35 | 40 | -43.35 |
| Won dispute | 100 restored | 3.35 | 20 | 76.65 |

The won case displayed a 20 countering fee and equal credit. The original 20 dispute fee remained. The refund case showed one retained processing cost across both refunds. These are historical processor amounts. Do not apply a second deduction or rewrite the historical supplier allocation. Dashboard inspection did not independently reconcile the connected payout or transfer reversals, execute the API recheck or establish live pricing.

### Connected account follow-up on 16 December

The sandbox transfer detail for the refunded case showed GBP 87.65 transferred and GBP 87.65 reversed in total. The GBP 36.40 partial reversal in its history is included in that cumulative total.

For the separate payout fixture the connected Dashboard showed the GBP 88.30 destination payment succeeded with zero fee. Stripe marked the manual GBP 88.30 payout paid on 7 December. The linked automatic payout completed on 7 December and contained four credits totalling GBP 268.85, three refunds totalling GBP 136.50 and the GBP 88.30 manual payout debit. This leaves GBP 44.05. The booking's GBP 88.30 credit and GBP 88.30 debit cancel within this batch. None of the GBP 44.05 is an additional payment for this booking.

This supersedes the Dashboard visibility limitation above. It establishes sandbox ledger inclusion only. The read-only recheck now requires both balance transaction IDs, their sources and net amounts, and an exact batch sum. API replay still needs a sandbox credential. No customer bank receipt or live fee schedule is established.

## 22 December 2026 | Four-stream coordination and reviewed integration checkpoint

**34/48 original scored criteria; 64.88% weighted (35.12 points remain).** Recomputed using exact fractions: 5*3/5 + 15*6/6 + 10*4/6 + 15*4/5 + 10*7/7 + 10*4/7 + 15*0/2 + 10*3/4 + 10*3/6 = 64.88095238. The historical 5 December 63.21% paragraph remains historical; the top current table has been corrected. Procedural lines and P2 are unweighted. No new original criterion was accepted.

Reviewed and staged two specialist commits into the Director-owned integration workspace without touching the specialists' worktrees or the original dirty feature checkout:
- UI: eda6885cd2e696f76633806ea580c83941e8cc39, provider cards and truthful fixed-package price label. Verified separate save controls, genuine ratings, provisional radius, category anchors, and mandatory customer-charge disclosure. Re-ran 38/38 combined rendered web, landing, comparison-loading and navigation/SEO tests on the pending integration tree. UI's four browser screenshots remain synthetic and owner approval/native journeys outstanding.
- Payments: 5c736821d3a07b86e07b1c6bba304cc69e33988d, unique bounded complete payout-credit evidence. Re-ran 15/15 direct matching tests on the staged integration tree, using existing dependencies read-only, explicit ts-jest transform path and no Jest cache. Initial transform lookup failed because backend dependencies are not installed in the integration workspace; corrected test invocation. This proves local fail-closed matching, not a bank receipt, live Stripe arrangement, actual fees or full reconciliation. No payment objects mutated.
- Engine: isolated worktree contains two uncommitted coverage implementation/test files. Specialist reports 227/227 tests; this is not independently replayed or integrated. Commit and handoff required, then unfiltered catalogue and full-address boundary work.

Remote git ls-remote confirms feature 659bd769f and main 285e8fd11 (21 main-only commits, 199 feature-only from merge base); current pending merge targets older bf3f01f47. Main-only parse5 security dependency delta remains outstanding. Two files remain unmerged: native authStore (15 conflict blocks) and knowledge source manifest (must review actual facts before regenerating). No full build, integrated CI, signed app, production deployment, live payment, migration or release. UI/Payments specialist commits are staged with the existing web redesign. Next Director checkpoint: reconcile auth initialization and OAuth/logout cleanup barrier in a bounded section, retain canonical actor/workspace invalidation and verification/deletion behavior, then resolve remaining auth conflicts and incorporate newer main. Only after semantic source review regenerate knowledge manifest and run integrated CI. No score inflation.

## 23 December 2026 | Director Engine integration checkpoint

34/48 original criteria; exact weighted 64.88095238%, remaining 35.11904762 points. Original issue checkboxes independently reread; no partial credit. Reviewed and applied the 16 differing Engine service/test paths from 11bd2b4a against 4446fec1; already-identical blobs retained. This resolves the four overlapping service/test reconciliation paths without replacing the full branch or touching the original dirty checkout. Comparison and quotation now bind road evidence to requested endpoints and precision, and inspection comparison/hold/conversion uses elapsed UK time with valid duration and insurance expiry. Added all-category guarded PostgreSQL journey suite plus updated legacy test fixtures. Independent Jest replay: six suites, 256/256 passed, zero skips, exit 0; initial transform lookup failed and was corrected using explicit read-only dependency path. No DB/network calls in that replay. Dedicated Engine PostgreSQL suite is staged for a separately coordinated isolated database replay; specialist's four passes are reported evidence, not independent acceptance. Real routing rights, provider eligibility and device journeys remain open. Main remote 42a5c2ca; feature remains 659bd769f. Next: complete independent PostgreSQL replay with an exclusive disposable database, then review the seven remaining payment code/test paths and reconcile unallocated processor dispute fees without supplier deduction. No live payment, deployment, release or paid activation.
## 23 December 2026 | 16:00 UK integrated candidate verification

Original issue checklists #1047–1056 re-read: 34/48, exact weighted 64.88095238%, 35.11904762 remaining. No new compound acceptance. Remote main 42a5c2ca and PR feature 659bd769f are both ancestors of integrated 6fb69cc7; PR remains draft and feature ref unchanged. Director independently ran web TypeScript --noEmit --incremental false: exit 0, existing installed dependencies. UI 0762bcd1 evidence reports reviewed: 12/12 layouts, no overflow, actions >=52 CSS px, controls >=48 px, light/dark and 130% text; static synthetic markup only. Include scoped visual evidence and Payments 13ba606c/91cf3a5b documents, no runtime changes. Engine handover 7998528751 confirmed no backend path delta since exact-lockfile 4/4 PostgreSQL and backend typecheck. Actual aggregate provider eligibility: 11 delivery and 6 inspection capabilities, zero currently approved/verified; previously approved capabilities require current public liability evidence. No approval or migration; authorized provider/admin re-verification needed. Payments handover 7998912802: 10 actual sandbox events and 6/6 source-bound ledger matches, £40 unattributed countered fees review-only. Empty live connected-account/charge/balance/payout lists do not establish fee payer or actual fees. UK Stripe standard pricing checked again; no bespoke agreement search; separate principal from processor fees, no dispute-fee pass-through or unauthorized deduction. Signed sandbox post-transfer dispute, routing rights, authenticated role/click and physical-device acceptance remain open. No production/payment activation or spend. Next: verify PR workflows cannot activate production, then normal fast-forward feature candidate if safe; role/navigation measured clicks and signed-device visual review. Task run-state lookup returned 404; handovers verified via GitHub, not assumed automation success.
\n
## 23 December 2026 | 17:00 UK emergency-switch integration

Original issue checklists and historical register reconciled: 34/48 scored criteria, 64.88095238% weighted, 35.11904762 points remaining. No new full criterion. Latest remote main 42a5c2ca and feature 659bd769f unchanged; draft PR remains unmerged. All three specialist runs recorded completed; exact handovers reviewed.

Director applied UI specialist 6f3846bf prototype to actual integrated TradeServicesHome, preserving existing transport/inspection feature flags and premium card design. Disabled categories now render non-navigable unavailable articles and are omitted from JSON-LD. Added exact working-source regression test, no proposed-mode fallback. Independent Node regression 34/34 passed (4 switch combinations plus SEO, homepage and card checks), zero skips; web TypeScript --noEmit --incremental false exit 0. SSR mocks, not physical browser/device acceptance. No flags altered.

Engine 68d64563 proposes Geoapify routing retention and credit-cap alternative; evidence-only, no activation. Review applicable terms, privacy, address precision and provider-specific budget before adapter implementation/acceptance; existing Google gate remains closed. Payments handover 8000877049 reports five additional PostgreSQL booking/dispute/refund tests passed with mocked canonical movements; no new Stripe-origin delivery or live fee evidence. Standard UK pricing reconfirmed; no dispute-fee pass-through. No production or paid activation.

Next: review actual workflow and deployment triggers before advancing draft feature, then authenticated role/click and signed-device journeys. UI verify disabled-category responsive and native parity; Engine validate routing alternative contract and genuine provider eligibility; Payments coordinate signed sandbox lifecycle and actual fee-payer evidence. Do not count specialist reports as independent Director test passes. Original dirty feature checkout and two untracked visual directories untouched.

## 23 December 18:00 UK — signed-in native entry checkpoint

Exact baseline 7921f541; source fix ae5433fed60ca1abb84ee808e8db74e3287842a5. Independently reproduced 7 failures out of 12 cases (expanded specialist diagnostic 05fc4112 to include blocked collection and recovery routes), then tested actual working source, no in-memory patch: 12/12 pass, no skips; native TypeScript exit 0. Signed-in transport and inspection require explicitly enabled settings; blocked direct entries no longer mount the marketplace. Guest access, directory category switching, historical jobs, stale/failing availability transitions and signed-device acceptance remain distinct checks. No backend or payment bypass claimed. UI specialist reported 24/24 browser fixture layouts on prior source.
Payments handoff 7cc5f2de: imported read-only [event delivery evidence](PAYMENTS_EVENT_DELIVERY_READINESS_2026-12-23.md); no configured connected payout destination in live or sandbox. Engine handoff: Geoapify written rights/cost clarification requested, no subscription or API activation. All three specialist runs completed, no whole criterion newly accepted. Original weights 5*3/5 + 15*6/6 + 10*4/6 + 15*4/5 + 10*7/7 + 10*4/7 + 15*0/2 + 10*3/4 + 10*3/6 = 64.88095238%, 34/48. Prior feature head 659bd769 has 13 successful historical PR workflows; integration evidence is separate. Remote main 42a5c2ca and feature 659bd769 verified ancestors. Keep draft and deployment/paid-evaluation release gates closed; no live change, spending, or production activation.

### 23 December 2026, 20:00 UK - Director integration checkpoint
Exact-parent review of UI specialist 9df2c95f against ff0a5496: nine scoped files, all parent comparisons passed. Integrated actor-bound service category switches and stale callback/result rejection; guest discovery and existing requests retained. Independent integrated-source native regression 113/113 and landing/actor parity 17/17, no failures or skips; native TypeScript noEmit exit 0; cached diff check passed. Tests use fixtures, not signed devices. Main 42a5c2ca and feature 659bd769 are both ancestors. PR remains draft; old feature CI 13/13 is historical. Workflow trigger review confirms backend deploy is main-push only and paid model evaluation requires exact approved PR SHA; broader preview/deployment preflight still outstanding. Engine 67ad3d71 reviewed, pending independent backend verification; payments latest run in progress at inspection. No new complete criterion: 34/48, 64.88095238%, 35.11904762 remaining. No live payments, production migration, paid activation or release. Next: independent Engine comparison/matrix boundary tests, authenticated role/click evidence and safe feature advancement; retain original dirty checkout and visual evidence.

### 23 December 2026, 21:00 UK - Director integration checkpoint

Original issue checklists #1047-1056 reread: 34/48, exact weighted 64.88095238%, remaining 35.11904762 points. #1055 final advisory is not a scored seventh item. Reviewed and applied Engine 67ad3d71 and 95b273fe (three exact-parent files, 102 insertions). Paused delivery/collection/recovery comparison rejects before new chargeable routing, rechecks after approved-base resolution and in-flight matrix, suppresses subsequent shared routing and writes; already issued request cannot be recalled. Offline inspection catalogue comparisons preserved with booking unavailable. Independent exact integrated-source Jest three suites 233/233, no skips, exit 0, repeated after correcting PowerShell config indexing; read-only existing dependency path, no fresh install, no database/network calls. Staged diff check passed. UI handover 8007886764: 42/42 fixture tests on 2447754d; signed app still blocked on feature advancement. Payments reports 18/18 local PostgreSQL HTTP with mock canonical movements and no actual Stripe-origin delivery; live connected-account/fee data empty. Engine 8007835995: routing supplier rights/cost clarification still open. Task state endpoint unavailable (404); handovers and branch heads checked independently. Remote main 42a5c2ca and feature 659bd769 are ancestors of integration. Work branch only; feature advancement still requires preview/deployment and paid-work preflight; draft stays open. No new complete criterion. Next: establish safe preview isolation and exact feature advancement, then authenticated role/click and signed-device acceptance; real provider eligibility, routing rights and actual Connect fee attribution outstanding. No production, live payments, migration, store release or paid activation.
### 23 December 2026, 22:00 UK - Director payout reconciliation checkpoint

Original issue checkboxes #1047-1056 reread: 34/48, exact weighted 64.88095238%, remaining 35.11904762. No additional complete criterion. Reviewed specialist 24a5a10c; all three exact-parent files matched 61c23743 before integration. Connected payout match now rejects inconsistent fee/net or converted currency and distinguishes original gross credit from net bank receipt; HTTP guard and regression included. Independently ran actual integrated-source Jest 22/22 passed, zero skips, exit 0, 7.195s; initial JSON CLI quoting failed, corrected with isolated temporary config. Specialist reported 41/41 PostgreSQL/HTTP and backend TypeScript, not independently replayed here. All three recorded specialist runs completed: UI preflight 71/71 (8009079159), Engine one genuine owner with two re-verification-required capabilities lacking public liability evidence (8009662212), Payments 8010322470. Owner VAT correction: platform not VAT registered; separate supplier status remains evidence-dependent; no repeated login or bespoke pricing request. Stripe standard pricing checked; no live fee ledger evidence and no dispute fee pass-through. Main 42a5c2ca and feature 659bd769 unchanged, main ancestor verified; 13 historical PR workflows passed; integrated prior candidate has no push runs. Feature advancement remains blocked by preview/deployment/spend isolation; draft remains open. No production, live money, migration, paid activation or store release. Next: establish preview trigger safety and exact-SHA feature advancement; coordinate one existing-provider re-verification through authorised admin/caller, no insurance waiver; UI signed QA only after approved SHA; Payments independently verify remaining Stripe-origin and fee attribution gates. Preserve original dirty feature and visual directories.

### 23 December 2026, 23:00 UK - Director deployment isolation and navigation checkpoint

Original checkboxes and weights #1047-1056 independently reread: 34/48; exact 64.88095238%, 35.11904762 remaining; no complete criterion newly accepted. Historical feature 659bd769 has 13 successful PR workflows; e91e9f6e no push workflows. All three specialists recorded completed: UI 8010870542 identifies unsafe iOS preview using live backend/Stripe and production identity; no build or install. Engine 8011352082 confirms separate documentary review of current public liability for two existing capabilities; no eligibility waiver. Payments a915fed7 evidence-only ledger document reviewed, seven independent aggregate identities reconcile 34 sandbox rows, GBP 1003.64 simulated payout debits; no live or bank evidence, signed delivery and fee attribution remain open. No dispute fee pass-through under current Stripe UK standard pricing; no further bespoke agreement search. Actual Vercel inspection found BOTH Git-linked projects automatically created READY preview deployments for the old PR and e91e9f6e work branch; primary project API/auth/analytics metadata applies to both preview and production; no decrypted values requested. Both have SSO preview protection, not proof of backend isolation. GitHub workflow audit shows production deployment main-push only, store dispatch-only, paid model evaluation exact-SHA gated. Commit 10b2debd adds official Vercel git.deploymentEnabled false for exactly the draft feature and Director integration branch; eight local JSON assertions preserve previous/main configuration and other branches. This source guard requires remote confirmation before feature advancement; no production setting changed. Independently ran seven existing navigation source suites: 64/64 pass, zero skips, exit 0. Not authenticated click measurements. Next verify guard on work-branch push, only then advance draft PR safely; UI prepare isolated iOS QA configuration, Engine coordinate single secure insurance re-verification, Payments source-bound signed sandbox evidence. Original dirty feature and visual directories preserved; no production activation, live payments, release or paid activation.
## 24 December 2026 00:00 UK — integrated CI recovery

Original issue counts recomputed: 3/5, 6/6, 4/6, 4/5, 7/7, 4/7, 0/2, 3/4, 3/6 respectively; 34/48 and 64.88095238%, unchanged. #1051 addendum tracked separately. Exact PR head 722c2b5b, base 42a5c2ca, draft/mergeable. All 13 PR workflows finished: 9 success, 4 failure. Backend and Release Certification share the knowledge-drift failure (four stale source fingerprints); 4,237 passed, 708 skipped, one failed in each overlapping run. Disposable PostgreSQL and runtime security passed; deployment and live/store gates skipped. Native auth-tour, native listing and release native job fail in workspace compatibility fixtures, base64-arraybuffer dependency and saved/service-navigation assertions. Do not bypass assertions or sign a broken candidate.

Reviewed actual changes since 9dddf419: exact gross payout credit/fee/net validation; immutable refund approval binding and late-error protection; inspection package duration recheck at conversion; paused category cards and JSON-LD. Reconciled knowledge catalogue with these facts, two newly cited helpers and current Stripe UK standard restrictions (no passing dispute fees to connected accounts; distinguish historical/sandbox from collection authority). Verified 159 source hashes; extraction tests 3/3 and actual-source knowledge Jest suites 45/45, no skipped tests. Initial npm exec could not find local ts-jest; rerun used existing dependencies read-only, explicit current-source config and no cache. No runtime payment code or production changes. Native fixes remain pending specialist coordination; no score increase.

Next checkpoint: Director owns shared auth/adapter fixture contract; UI owns remaining native review and navigation fixtures. Review and test both before advancing the draft again, avoiding unnecessary CI runs. Payments source membership evidence 03a57274 establishes three unique sandbox payout debits totalling GBP 1,003.64, not bank receipt or payout-object paid status. Engine reports isolated PostgreSQL four-category verification; real insurance/routing permissions still outstanding. Signed builds remain gated by CI and spend/isolation verification.
### 24 December 2026, 01:00 UK - Director native review and payout evidence integration
Original weighted checkboxes independently reread: 34/48; 5*3/5 + 15*6/6 + 10*4/6 + 15*4/5 + 10*7/7 + 10*4/7 + 15*0/2 + 10*3/4 + 10*3/6 = 64.88095238%; remaining 35.11904762. No new full criterion. Exact feature 722c2b5b/main 42a5c2ca remains draft/mergeable; 9/13 CI successful, four failed. Reviewed UI 2b35d1fd single test-file patch and exact parent match, applied to integrated ba62a13e; independent review return replay 12/12 passed with zero skips (react-test-renderer warnings), committed cab8a9b5. This fixes test harness compatibility with canonical workspace, not physical device acceptance or runtime change. Reproduced remaining auth-tour failure: obsolete lib/nativeWorkspace fixture lacks hydrateWorkspaceProfile; canonical adapter is lib/tradeWorkspaceAdapter, do not add duplicate store or weaken assertions. Reviewed Payments 03a57274 source membership and handoff 8014948618: three unique sandbox payout amounts 88.30, 44.05, 871.29 GBP; total 1003.64, all itemized report statuses in_transit (not paid or bank receipt). Earlier payout within later batch is separate, never double-count. Current standard UK Connect pricing verified; fee payer remains unproven; no dispute-fee pass-through. Engine latest run completed without a retrievable result or new branch commit; prior PostgreSQL handover retained, no new verified credit. Next: Director fix auth fixture against real canonical store and replay full auth-tour; UI owns Saved and directory regressions; Engine secure insurance/cost rights; Payments signed isolated account-scoped event evidence. Preserve original dirty checkout and visual folders. No live payments, production changes, new spending or releases.

### 24 December 2026, 02:00 UK - Director native navigation and auth recovery checkpoint

Original checklist recount 34/48; 64.88095238% weighted, 35.11904762 points remaining. No additional complete criterion accepted. Exact remote main 42a5c2ca and feature 722c2b5b, draft mergeable; current PR CI 9/13 successful, failures backend, release, mobile listing and auth-tour. Independently reviewed actual target-to-3870dcf two-file delta (both exact expected parent blobs), integrated and replayed Saved / marketplace navigation: 14/14 passed, zero skips, commit e0942abf. Canonical store rendering, owner/personal/staff scope transitions, disabled/unconfirmed category guards and retained history verified; fixtures, not signed devices.
Director migrated local auth-recovery fixture to actual canonical workspace store/adapter, real Zustand snapshots and mutable subscribed auth harness; suspended remembered selection remains private. Independent 35-case run: 27 passed, 8 failed. Remaining failures: workspace-loading vs AUTH_RECOVERY_REQUIRED errors (3), pending sign-out cleanup barrier (2), external actor change during login/signup (2), role elevation recovery state (1). Do not weaken assertions or advance PR until semantic review resolves failures. This single uncommitted auth fixture is deliberately preserved in Director workspace; no other stream should edit it. No failing fixture included in commit.
Engine 8016209090: specialist 72/72 geography tests including GB public postcode network, other cases synthetic; identical marketplace paths on the inspected heads. No independent replay this run; original UK coverage acceptance has NI commercial data gap and no scope change; retain #1049 4/6. Payments 3d7eac79 reviewed: exact GBP 88.30 sandbox payout historical paid vs later itemized report in_transit conflict, not a confirmed canonical current status; three report rows total GBP 1003.64, no bank receipt. Sandbox GB Express fee payer application_express does not establish live arrangement. Canonical account-scoped read and signed Stripe-origin delivery pending. Current UK standard pricing confirmed, no dispute-fee pass-through.
Next: Director owns remaining eight auth-recovery semantic failures and full auth-tour replay; UI prepare isolated signed QA without dispatch until complete CI; Engine secure one provider's insurance review and routing rights, no duplicate calls; Payments canonical account-scoped evidence. Original dirty checkout and visual directories preserved. No production, live funds, release or additional paid activation.

### 24 December 2026, 03:00 UK - Director completion security and payout scope checkpoint

Original issue checklists reread: 34/48 scored, exact 64.88095238%, remaining 35.11904762 points. #1049 procedural no-paid-activation line and #1055 final advisory excluded, #1051 addendum and #1056 separate. Feature 722c2b5b/main 42a5c2ca draft/mergeable; 9/13 completed CI success. All three specialist runs completed. Reviewed Engine 3f2041ac: exact parent source and absent new test confirmed; integrated only its two files. Independent 56/56 tests (completion proof, evidence and booking status, three suites, no skips, exit 0). Reject terminal code issuance, non-string code and challenge bound to another customer; valid handover preserved. Initial Jest config UTF-8 BOM failure corrected; tests use existing dependencies read-only and synthetic database/private storage, not a full PostgreSQL or real document journey. Reviewed Payments 3d967bd0: separate GBP 214.57 platform sandbox payouts reported paid, distinct from GBP 1003.64 connected payouts; 19/19 specialist API assertions, not independently fetched; never combine. No signed delivery or actual bank receipt. UI 8017445579 reports 321/321 integrated native fixtures, not signed devices. Independently reproduced eight auth-recovery failures (same 27/35); retained uncommitted fixture; do not weaken assertions or advance PR until semantic corrections. No full criterion newly accepted. Next Director checkpoint: review recovery ordering and actor changes, test canonical state transitions, then full native CI. UI keep physical-device build isolated, Engine replay completion with isolated PostgreSQL and review genuine insurance/routing rights, Payments account-scoped connected payout and signed lifecycle. No production, live payments, migration, release or paid activation.
### 24 December 2026, 06:00 UK - Director canonical native CI recovery and specialist integration

Original issues #1047-1056 reread: 34/48, 64.88095238% weighted; 35.11904762 remaining. #1055 3/6. No additional whole acceptance criterion. Main 42a5c2ca and previous draft head 722c2b5b are ancestors; prior PR CI 9/13 successful, four failed. Auth recovery source and tests 299aa3ae previously pushed. Reproduced exact auth-tour workflow 100/124; all 24 failures in obsolete native workspace harness. Migrated harness to actual canonical adapter/store, Zustand snapshots, compatibility probes, permissions/generation and current actor checks; no runtime change or assertion bypass. Initial CRLF anchor failed before write; two stale fixture expectations corrected. Exact auth-tour replay 124/124, mobile listing workflow test command 705/705 (overlapping tests, do not sum), zero skipped/failures, native tsc --noEmit exit 0. Final auth log SHA256 44BCE19556529246FDD152C5DD6BEB95815F57B96E81246F5B8F439C03D0E51E. Commit e3b145a3 pushed and remote confirmed. UI 5d81871d reviewed exact parent files and independently integrated b5c92a8c; guest save focus/text contrast and 48px minimum; 11/11 independent component tests, UI 6/6 browser fixtures, no signed device claim. Engine 23ad6af8 four category isolated PostgreSQL cancellation/capacity cases 4/4 specialist-reported, chain still needs director replay; genuine eligibility/routing unresolved. Payments b8f45c8f reviewed and integrated as evidence-only bc47cb57: 163 unique sandbox events, 61 matched identity pairs, no supplier bank receipt, signed delivery or live fee allocation; no new app test credit. All three specialist runs completed. Standard UK pricing checked, no special negotiated agreement. Prior paid/in_transit conflict remains open. Source preview disabled for both work and feature branches; production deployment main-only, paid evaluation exact approved SHA only. Advance draft only by ordinary fast-forward after fresh remote ancestry check. Next: inspect exact-head fresh CI, independently replay engine chain, authenticated role/click evidence, signed isolated device journeys and owner visual acceptance; payment specialist to establish canonical connected account and signed Stripe-origin evidence, no duplicate event counting. Original dirty feature checkout and two untracked visual folders preserved. No production, live funds, paid activation or store release.

### 24 December 2026, 07:00 UK - Director exact-head CI correction

Original issue weights/checklists independently reread: 34/48, 64.88095238% weighted, 35.11904762 remaining; no new complete criterion. Exact feature/integration parent 72ce9730, main 42a5c2ca. Fresh PR CI finished 11/13 successful, including Mobile Listing and Mobile authentication/guided tour; backend and Release Certification failed. Backend 4242 passed, 708 skipped, one knowledge-drift failure; release native parity 1341/1342, one stale bootstrap assertion; backend typecheck, disposable PostgreSQL, runtime-image security, web/native typechecks and product/release contract passed. Production deploy, paid evaluation and live/store smoke skipped. Reviewed source diffs 1f59fdb3 and 299aa3ae, clarified customer-bound completion and native recovery in knowledge catalogue, refreshed only two stale hashes and review date (159/159 verified). Corrected workspace test expectation to AUTH_RECOVERY_REQUIRED and explicitly assert no scoped dispatch while unverified; no runtime auth bypass. Independent local native workspace/auth recovery 79/79, backend knowledge 45/45, no skips, exit 0; first npm test could not locate Jest, rerun used existing read-only dependency path with no cache. UI run completed without retrievable latest result; branch 5d81871d already integrated, no new verified deliverable. Engine handoff 8023501206 confirms pending test chain compatible with exact target, preserving account deletion schema; no new DB replay this run. Payments handoff 8023923061 confirms sandbox GB Express application_express fee payer and application losses; OAuth cannot read connected payout, scoped sandbox credential and signed Stripe-origin transport remain gated. No new live fee or bank receipt evidence. UK standard pricing rechecked; no dispute fee pass-through. Next: independently inspect fresh exact-head CI; Engine exact-target PostgreSQL test chain, coordinate exclusive DB ownership; UI isolated signed QA after relevant green CI; Payments secure least-privilege sandbox-only connected read, no repeated event aggregation. Original dirty checkout and visual evidence preserved. No production, live funds, paid activation or store release.

### 24 December 2026, 08:00 UK - Director green CI and reviewed lifecycle integration

Original issue acceptance weights rechecked: 3/5, 6/6, 4/6, 4/5, 7/7, 4/7, 0/2, 3/4, 3/6 = 34/48 scored criteria; 64.88095238% weighted, 35.11904762 points remaining. Procedural constraints and #1056 unweighted. No new full criterion. Exact preceding draft d6ac3025d5ff11b21d0d9ce2f2c4887b17905c9b and main 42a5c2ca: independently fetched all 13/13 PR workflow results, all completed successfully (Release Certification 51531724149; Backend CI 51531724096; Mobile authentication 51531724046). Green CI is not signed-device or production acceptance.

All three specialist runs recorded completed. Engine handover 8025329566: independently reviewed sequential three test-only patches 8a3e247d, b2da86eb, 23ad6af8; exact parent and final blob verified; integrated in a191d6fde6b30ff9ae7533db7cd3e2ca5e48bc4f, one test file, 83 insertions/1 deletion. Specialist isolated exact-target PostgreSQL replay passed 4/4, zero skips, across delivery, collection, recovery and inspection with synthetic eligibility, routes and payments. Director independently ran six related integrated-source regression suites: 192/192 passed, zero skips, exit 0, no database/network calls. No independent Director PostgreSQL replay in this run; retain explicit ownership and isolated resource lease; do not count repeated tests as new acceptance. No schema replacement; main AccountDeletionRequest preserved.

Payments handover 8025659725: reviewed exact-parent deltas 7fa55990 and 5bbd8302, integrated in 3b995949a1f6f2a76096721a8e1afa5356bad2ce. Reject invalid/nonpositive/noninteger or contradictory canonical connected payout amounts and retain latest outcome without treating batch credit as bank receipt. Added unit and HTTP boundary tests; independent actual-source payout Jest 37/37 passed, exit 0, no skips; HTTP/DB replay pending. Updated reviewed knowledge fact and only changed source fingerprint; 159/159 fingerprints, 3/3 extraction and 45/45 knowledge tests passed. Current public UK Stripe standard Payments/Connect pricing rechecked; no bespoke agreement search, no automatic dispute fee pass-through, no connected-account live fee or bank receipt inference.

UI handover 8024750553: exact d6ac3025 production Next build and 53/53 HTTP/SEO checks reported passed, six screenshots [59b6242f](https://github.com/carmaziums/carmazium/tree/59b6242f79df1ff0ee638e04f3ae8bc708359f10/docs/trade-exchange-v2/evidence/release-web-d6ac302-ui-final). Performance measurement invalid because all browser samples hidden; do not credit FCP/LCP. Standard public-repo hosted Android QA runner reported no incremental charge; authenticated dispatch unavailable in specialist connector. No signed candidate or visual acceptance.

Next: verify fresh exact candidate CI before isolated Android normal-loopback QA dispatch, then #1047 authenticated role/click evidence, visible browser performance and independent signed iOS, genuine insurance and routing rights/NI gap, payment HTTP/DB regression and Stripe-origin connected-account scoped evidence. No production deployment, paid evaluation, migration, live payments or store release. Original dirty feature and untracked visual evidence preserved.
