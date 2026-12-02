# Trade Exchange 2.0 — evidence and implementation register

Director specification: 2 December 2026. Parent: [#1046](https://github.com/carmaziums/carmazium/issues/1046).
Baseline: `246c91676b2e1e8c5350bdeb3ce959310e0346eb` (includes #1045).
This is an upgrade of the existing repository, backend, account and storefront. No new website or identity architecture.

## Verified baseline

### Live public journey (2 December, Cloud Browser)

- `/` → open main menu → TradeXchange → TradeXchange Overview → `/auctions`.
- `/auctions`: “Find the service. Grow your business.”, 91%/9% prominent. The recent overview refresh is already live; do not mistake it for the fixed-price marketplace.
- Transport card → `/services/delivery`: explanatory transport page, three buttons for delivery/collection/recovery.
- Delivery button → `/services/delivery/new?kind=delivery`: signed-out screen asks for sign-in to post a request and receive provider quotes.
- Two clicks from open overview to the request sign-in gate (transport category, delivery), and five actions from the homepage including opening the menu to the request gate. The sign-in action itself was not completed. No booking was created.
- The header groups Vehicle Auctions, Vehicle Transport, Vehicle Inspections, Finance and Warranty under TradeXchange. Footer and homepage TradeXchange links target `/auctions`.
- Screenshots were observed in the browser for homepage and refreshed overview. No fabricated screenshot or rendered-after evidence is included. No responsive breakpoint/physical-device audit claimed.
- Authenticated private customer, dealer, provider, multi-capability and administrator journeys remain **NOT VERIFIED** in this session. Current cloud session is signed out.
- Live shared Pulse Cars storefront reproduced the badge discrepancy: Delivery & Recovery and Vehicle Inspection badges remain visible despite both capabilities requiring reverification in the database. The branch correction prevents this; production correction is not yet deployed.

### Production database (read-only aggregate queries)

Project `bwtnzmevjlowwronylxm` (mazium) is active and healthy; PostgreSQL 17.6. No production records modified.

| Observed item | Result |
|---|---:|
| Non-deleted contractor records |12|
| Linked existing DealerProfile business records |12|
| Contractors without that shared business record |0|
| Existing business logos |1|
| Copied contractor name differing from authoritative business name |1|
| Capabilities with APPROVED status |2 (one DELIVERY, one INSPECTION)|
| Those approved capabilities' verification state |Both REVERIFICATION_REQUIRED|
| Capabilities with current VERIFIED evidence |0|
| Pending DELIVERY capability |1 (IN_REVIEW)|
| Rejected capabilities |16 across DELIVERY/INSPECTION/FINANCE/WARRANTY|
| Service jobs |10: 1 OPEN, 6 EXPIRED, 3 CANCELLED|
| Service payment rows |0|
| Providers with linked Connect account |7|
| Providers marked Connect onboarding complete locally |1 (not live Stripe readiness proof)|

Unique database indexes enforce one contractor and one business profile per user, one capability per contractor/service type, and unique payment job/session/intent/transfer/refund IDs. RLS is enabled on the six inspected contractor/business/job/quote/payment tables. The `tradexchange-documents` bucket is private. These observations do not certify every RLS policy, storage policy, recovery point or identity match.

Provider readiness is a real launch dependency. Do not auto-approve, invent documents, populate rates/coverage, merge accounts, or infer that one provider's verification permits all activities.

### Source architecture and reuse

| Concern | Existing implementation | Decision / gap |
|---|---|---|
| Account |`User`, unique user IDs, current role/staff resolution|KEEP identity and login; roles must not duplicate accounts|
| Business |`DealerProfile` used for Partner businesses, unique userId|KEEP as authoritative shared business record; do not rename destructively|
| Provider extension |`ContractorProfile`, unique userId, capabilities|KEEP as operational extension, not another storefront identity; stop relying on copied names/addresses for public presentation|
| Core KYC |`DealerKyc`, shared Partner onboarding|REUSE valid evidence; audit identity/address change reverification|
| Capabilities |`ContractorCapability`, unique contractor/serviceType, current evidence helper|REUSE approval gate; DELIVERY currently groups collection/recovery, so future offering approval must verify the specific activity|
| Public storefront |`/profile/[id]`, ProfilesService, shared reviews|IMPROVE with service anchors and inventory; no new storefront record|
| Alternate seller storefront |`/seller/[id]` and `/seller/[id]/listings`|MERGE canonical navigation into shared profile only after ID/visibility/review compatibility is verified|
| Identity drift |`TradeTeamService.syncBusinessIdentity` copies name, phone and businessAddress into provider fields|A copied address is not geographic coverage. Read public name/logo from shared identity; migrate operational coverage separately|
| Public badges |ProfilesService checked APPROVED only|FIX: use current verification expiry/status helper, with regression tests|
| Public privacy |Public profile selects businessAddress and contractor serviceArea|Audit explicit public-display permission before storefront expansion; do not reuse these as public residential location or service coverage|
| Geography |`listings/search-geo.ts` bounding query and haversine; capability postcode-area matching|REUSE discovery math; new collection/destination coverage must be separate|
| Road routing |`delivery.service.ts` Google Distance Matrix; web `api/delivery-distance`|REUSE existing provider/key; web client-supplied rate is not authoritative service pricing; no silent straight-line fallback|
| Payments |ServiceJob/ServiceQuote/ServicePayment, Stripe checkout then Connect transfer|REUSE verified lifecycle/ownership/idempotency/refund/reversal safeguards; audit commercial arrangement before new bookings|
| Notifications |Existing branded email, in-app, native deep links|KEEP delivery infrastructure; update new-booking destinations at coordinated cutover|
| Dashboard |Dealer, Partner and service pages and sidebars|CONSOLIDATE functionality; do not stack a fourth dashboard|
| Native |Existing React Native Services, CreateServiceJob, PartnerDashboard and job screens|IMPROVE these native screens using same APIs. Code mapping is not physical-device proof|
| Deployment |Backend Fly workflow on main; web existing Vercel setup; native release workflows|Use branch/PR. Merging backend changes can deploy; do not merge broad unfinished programme|

## Before-and-after navigation plan

The source reference inventory `navigation-references.json` records 468 matching references with file/line/text. It includes current web, backend notifications and native sources, excluding unit-test fixtures. It is a review worklist, not proof every dynamic link is inventoried or that any redirect has shipped. Individual references remain pending cutover review.

| Current route/element | Location / users | Classification | Replacement and compatibility |
|---|---|---|---|
| `/auctions` TradeXchange Overview |Header/footer/homepage, public|REPLACE|Retain URL initially; four service category links go straight to provider results, prominent provider proposition. Keep vehicle auctions distinct in main navigation. Update metadata without inventing a second overview|
| `/auctions/browse`, `/auctions/live/[id]` |Dealer auction access|KEEP|Independent Vehicle Auctions destination; retain trade guards and no pre-win private details|
| `/auctions/how-it-works` |Auction education|KEEP|Contextual auction help, not a gate to service discovery|
| `/services/delivery` |Overview/retail/auction links, public|REPLACE|Transport provider catalogue on existing route, `kind=delivery`, `collection` or `recovery`; direct category filters. No new transport explainer|
| `/services/inspection` |Overview/retail links, public|REPLACE|Inspection provider catalogue on existing route, package calculator uses one vehicle location|
| `/services/delivery/new?kind=...` |Old transport actions/native links|REDIRECT|At cutover preserve kind/authorised context and forward to transport catalogue; retain old clients' actionable upgrade response|
| `/services/inspection/new` |Old inspection action|REDIRECT|At cutover forward to inspection catalogue with authorised context|
| `/services/jobs` |Customer dashboard/history|IMPROVE|One “Bookings” destination for new bookings and legacy requests/history, clear pending/confirmed/completed statuses|
| `/services/jobs/[id]` |Customer email/notifications|KEEP|Continue original terms and legacy state machine; permission checks unchanged|
| `/dashboard/partner` |Partner/dealer capability settings|IMPROVE|Authoritative My Services/Add Capability configuration, existing identity/KYC/payments reused; simple inline price/coverage/availability controls|
| `/dashboard/service` |Provider overview / duplicate entry links|MERGE|Fold overview actions into existing business workspace after role audit. Keep compatibility redirect to correct account workspace|
| `/dashboard/service/jobs` |Provider work feed|REPLACE|Bookings/upcoming work; outstanding quote-based jobs available under history/legacy work until finished|
| `/dashboard/service/jobs/[id]` |Provider notifications|KEEP|Legacy obligations and evidence remain accessible; new bookings use authoritative booking detail with correct permissions|
| `/dashboard/service/capabilities` |Old add-service links|REDIRECT|Existing mappings already target `/dashboard/partner#provider-services`; consolidate links there|
| `/dashboard/service/capabilities/[id]/verification` |Capability evidence|IMPROVE|Preserve evidence/expiry enforcement; contextual panel from My Services, no repeated core KYC|
| `/dashboard/service/capabilities/[id]/matching` |Coverage settings|REPLACE|Separate collection and destination rules in same My Services destination; do not reinterpret copied businessAddress|
| `/dashboard/service/settings` |Legacy settings links|REDIRECT|Existing mappings target Partner business settings; retain compatibility|
| `/dashboard/service/messages` |Provider inbox|MERGE|Existing account inbox with booking context; do not merge conversations or staff permissions blindly|
| `/dashboard/dealer` |Dealer overview|IMPROVE|Relevant business capabilities and bookings directly reachable; one or two clicks target|
| `/dashboard/dealer/earnings`, `/dashboard/dealer/finance` |Finances|IMPROVE|Classify service gross/commission/allocation/refund/payout in shared finances after permission audit|
| `/profile/[id]` |Shared public business profile|IMPROVE|Canonical business with `#delivery`, `#collection`, `#recovery`, `#inspection`, `#vehicles`; reuse identity/logo; no private addresses|
| `/seller/[id]`, `/seller/[id]/listings` |Retail seller identity|MERGE|Public inventory section on canonical profile, preserve old seller ID translation, no naive redirect by mismatched ID|
| `/dashboard/admin/services` |Administrator|IMPROVE|Existing provider eligibility/jobs/payments with quote/booking conversion and routing usage metrics|
| `/services/finance`, `/services/warranty` |Existing specialist products|KEEP|Preserve specialist terms/eligibility; separate contextual products, not newly activated service capabilities|
| `/become-a-partner` |Recruitment|IMPROVE|Free core presence, provider-set rates, 9%/91%, existing-account activation; reconcile existing £1 core identity charge wording before launch|
| New legacy-job CTAs and `PUT jobs/:id/quote` for new fixed-price work |All channels|RETIRE|Only after new workflow verified; legacy existing jobs keep original quote/obligation access|
| Native Services / CreateServiceJob / ProviderJobs |Android/iOS|REPLACE|Browse/calculator/book in existing native navigation, old deep-link compatibility; do not change bundle IDs|
| Windows store application |Existing installation|IMPROVE|Identify actual packaging/release before claiming parity; current device testing pending|

Proposed main navigation: Vehicle Auctions / Buy Cars / Sell My Car / Trade Exchange. From Trade Exchange a category click opens results directly; from a result one click opens the existing business's relevant service section. Existing business dashboard exposes My Services, Bookings, Messages and Finances directly when authorised. These are intended click targets, not measured post-change results.

No replacement/retirement/redirect in this plan is activated in production by the foundation PR. Old and new new-job models must not be simultaneously offered.

## First engineering tranche

- Exact integer/BigInt monetary arithmetic with bounded PostgreSQL Int amounts, deterministic half-up rounding and 9% fee plus exact provider remainder. Existing service settlement now calls this shared arithmetic; no change to advertised fees.
- Pure provider-configurable fixed, hourly, per-mile, banded and tiered models; minimum/base/supplements/discount timing/provider-tax treatment. Route and billable mileage separate, each route leg charged at most once. Unknown/negative/duplicate/excessive inputs rejected.
- Immutable in-memory serialisable quote snapshots, rule version and expiry checks. **Not yet database persistence or a booking/payment authorisation.** Must attach validated service/vehicle/address/availability evidence and persist privately before end-to-end acceptance.
- Independent collection/destination coverage rules using existing postcode validation and discovery geometry. **Not yet indexed database marketplace search.** Discovery distances never become priced road distances.
- Opt-in routing adapter reuses existing Google integration, explicit failure, timeout, no key leakage, no fallback and no real requests in tests. **Not registered as a live endpoint**; address-level requotation, request budgets and permitted retention must precede activation.
- Public service badges use current verified evidence; provider public name reads authoritative shared business identity even if historical copy differs.

No schema migration, production deployment, new paid service or app release is part of this tranche.

### Local verification evidence

- Seven focused suites: **124 tests passed** (pricing, coverage, routing adapter, public profiles, legacy service acceptance, payment hardening and lifecycle hardening).
- Backend TypeScript check and Nest/SWC build passed (551 compiled files).
- Final broad backend run: **2,425 passed / 99 skipped / 0 failed**, 194 passed suites, 15 skipped. A previous run caught the deliberate MaziuM knowledge fingerprint guard after updating legacy split arithmetic. Reviewed the existing service knowledge facts: 9%/91% split and live workflows remain unchanged. Refreshed the source fingerprint; two focused knowledge suites (41 tests) and the final broad run passed.
- No real Maps calls, customer payments, database mutations or native store operations were used for tests. Skipped database-backed suites are not claimed as verified.

## Data model and rollout decisions

1. Reuse User → DealerProfile/core KYC and ContractorProfile → ContractorCapability. Do not create BusinessProfile or a separate identity table.
2. Add service offering/configuration records only after auditing current data and ownership. A configuration refers to existing capability and category, and never stores another business name/logo. Transport subcategories need activity-specific eligibility checks. Unknown fields default unpublished.
3. Immutable pricing revisions, private quotation snapshots and capacity reservations are genuinely new domain data, not duplicate identities. Prefer linkage to existing ServiceJob/ServicePayment lifecycle where safe. A new automatic quotation must not trigger competing-provider notifications or decline unrelated quotes.
4. Capacity reservation and job/payment creation require database transactions, uniqueness and locking; a pure state machine or in-memory check is insufficient. Persist idempotency keys and validate expected snapshot/customer/capability before checkout.
5. Additive migration plan must include RLS/no public grants, DB constraints, backup evidence, rehearsal and rollback. No production migration drafted blindly or applied in this tranche.
6. Build/verify gated new flow and provider setup in staging. Maintain single server-controlled cutover decision; close new legacy entry points only when the new catalogue/quote/booking/payment flow is accepted. Existing legacy jobs keep original terms and routes.
7. Store release status must be freshly checked before any native release; no releases undertaken here.

## External activation dependencies

- No currently eligible provider in observed production state. Providers must supply current approved evidence and real rates/coverage/availability; admin approval cannot be invented.
- Stripe connector exposes only the live Mazium account. No sandbox account is available through that connector in this session. Existing mocks do not satisfy real Stripe sandbox checkout/webhook/refund/payout acceptance. No live test payments were made.
- Existing code implements platform charges followed by source-linked Connect transfers, rather than ordinary-bank-account redistribution. Confirm actual Stripe account arrangement, permissions, fees and settlement timing. The public UK Connect tariff is not proof of this account's contracted fees.
- Preserve the 91% provider allocation: processing/Connect costs and any commission VAT must fit the platform's approved 9% economics or be escalated, never silently deducted from providers. Commission VAT, provider VAT and refund/chargeback terms remain unapproved; code's tax options do not settle those decisions.
- Google Distance Matrix is already used. Its current policies restrict storing/caching results. Do not assume a durable road-distance cache or immutable route snapshot is permitted. Confirm applicable licence/retention/attribution and existing budget; use an approved alternative only within authorised costs. Adapter has no persistent cache, and integration is disabled.
- Authenticated role/device journeys, staging deployment, backup/restore and physical Android/iPhone/Windows verification remain unverified. Existing tests and source inspection do not replace them.

Primary sources checked 2 December 2026:
- https://developers.google.com/maps/documentation/distance-matrix/policies
- https://stripe.com/gb/connect/pricing
- https://docs.stripe.com/connect/separate-charges-and-transfers

## Acceptance scoring and status

Use the director's weights (5/15/10/15/10/10/15/10/10). Final functional acceptance is scored only when the complete relevant criterion has demonstrated evidence, including required manual/integration/deployment steps. Do not award whole-area points for a helper, draft PR, passing mock or an issue being opened.

**Overall verified end-to-end acceptance: 0%.** This deliberately conservative baseline does not imply no engineering progress: unit-tested foundation code and verified audit observations above are completed artefacts, but no new customer/provider marketplace journey is accepted yet. No invented intermediate percentage is substituted for missing evidence.

| Area / task | Weight | Current evidence | Final acceptance |
|---|---:|---|---|
| Audit/navigation #1047 |5|Public UI, source, read-only DB, route worklist and plan|Pending authenticated roles/device/complete link classification|
| Marketplace/storefronts #1048 |15|Existing canonical profile; badge/name correction tested|Pending catalogue and service sections|
| Geography #1049 |10|Coverage and routing adapter unit tests|Pending DB queries, actual route/budget/licence, full addresses|
| Pricing #1050 |15|Deterministic domain pricing and snapshot tests|Pending configuration/API/persistence and tamper/concurrency integration|
| Dashboard #1051 |10|Existing routes audited|Pending unified management journey|
| Booking #1052 |10|Existing legacy lifecycle regressions|Pending direct bookings/capacity/completion journey|
| Payments #1053 |15|Existing split corrected/tested; live connector identified|Pending actual sandbox and commercial/tax approval|
| Integration #1054 |10|Native routes and legacy references mapped|Pending web/native/device/cutover evidence|
| Security/deployment #1055 |10|Focused regression/typecheck evidence|Pending complete security/a11y/performance/staging/rollback verification|

Additional expenditure caused by this work: £0. No new subscriptions, billable routing calls, funds movement, production mutations or release changes.

## Provider configuration tranche — 2 December 2026

Added private owner configuration endpoints on the existing service API:

- `GET /services/offerings/my` returns the latest draft for each owned capability/category.
- `PUT /services/capabilities/:id/offerings/:category` saves a new immutable revision with `expectedRevision` and `configuration`.
- Both fail closed unless `TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED=true`. The flag is not configured or activated by this change. The write also requires the existing Partner Agreement guard and is rate-limited.

The single additive `ServiceOfferingRevision` model references the existing capability and business owner's User. It stores no duplicate business name, logo, address, core KYC or payment identity. Delivery, collection and recovery configurations share the existing DELIVERY capability; inspection requires INSPECTION. These are drafts, not approvals for individual transport activities. No automatic publication, new booking, routing request, quote acceptance, checkout or payout is enabled.

Configuration supports provider-entered pricing rules, separate collection/destination coverage, inspection packages, supported vehicle types, weekly capacity windows and unavailable dates. Missing configuration is permitted as a draft and explicitly listed; no rates or coverage are invented. Radius drafts refer to the existing operating base, with no client-supplied latitude/longitude. Actual geocoding, precise-address coverage and publication eligibility still need integration. Instant booking in a draft is a preference, not proof of available capacity.

Every save locks the existing capability within a database transaction, checks current ownership and the undeleted shared business, verifies the expected revision, assigns the pricing version on the server and appends the new configuration. Competing saves must yield one success and one HTTP 409 instead of silently losing an update. Previous configurations remain unchanged. Staff are not granted owner configuration rights; appropriate delegated service-management permissions remain a separate required implementation.

The migration `20261202150000_service_offering_drafts` creates one private table with foreign keys, uniqueness/check constraints, RLS, no public access policies/grants and an update/delete rejection trigger. It has **not been applied to production**. Disposable CI exercises migration replay, ownership, concurrent initial saves, historical price preservation and immutability. Unit tests alone do not establish database guarantees.

Rollout: review/rehearse the additive migration, confirm backup/restore and database execution identity, deploy with the flag absent, then enable only in the approved staging environment. Rollback is to disable the flag/revert API code while retaining the private revision table. Do not drop configuration history as a routine rollback. No existing route is retired until the replacement marketplace is accepted.

Laptop development checkout is prepared on branch `work/tradexchange-v2-laptop`. Desktop Commander command execution is verified. A dedicated local-only Chrome test endpoint has been started and responds, but authenticated page interaction and physical app journeys are still unverified. Passwords supplied in chat have not been entered, recorded in code or logged.

## Second instruction — integrated web implementation (in review)

Implemented in this branch, not activated:

- Existing `/dashboard/partner`: inline service editor, no extra dashboard/profile. Delivery/collection/recovery reuse DELIVERY; inspection reuses INSPECTION. Price, minimum, base charge, VAT, separate coverage, packages, weekly capacity and holidays are together. New providers still activate capabilities through existing My Services. Draft saves remain owner-only with revision conflicts; advanced existing pricing is preserved rather than silently overwritten by the simple editor.
- Existing `/services/delivery` and `/services/inspection`: optional provider grid/list, existing responsive retail filter panel, business name/category/vehicle/postcode-coverage filtering, stable name ordering and pagination. No duplicate providers per category, no synthetic reviews/job counts/availability. Shared logos/names come directly from DealerProfile. Only the outward operating postcode is sent in cards.
- Existing `/profile/[userId]#service-{category}`: service sections and calculator; collection/destination/vehicle query parameters carried from search. No new public storefront record or URL.
- Explicit publish/pause history selects an immutable saved revision. Saving another draft cannot alter the published price. Public listing and quotation require shared KYC/business approval, email verification, active service switch and current capability verification. Expired/reverification-required providers disappear from new searches; existing jobs remain unchanged.
- Server-side postcode quotations retrieve the published rule, reject client rates/mileage, check separate coverage/vehicle/date, use road routing only when both routing and snapshot-retention gates allow it, recheck eligibility, and persist a private immutable estimate with 15-minute expiry and exact 9%/91% allocation. Inspection packages do not call transport routing. Estimates are explicitly NOT bookings; capacity/full-address/payment checks remain outstanding.
- Additive migration `20261202180000_marketplace_publication_quotes`: append-only publication events and private quotation snapshots, restrictive foreign keys, RLS, no public grants, immutability triggers. No production application.

Flags (all absent/disabled in production): `NEXT_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED`, `TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED`, `NEXT_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED`, `TRADEXCHANGE_MARKETPLACE_ENABLED`, `TRADEXCHANGE_ROAD_ROUTING_ENABLED`, `TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED`. The marketplace flag is for isolated development/staging ONLY until booking, payments, native parity and every legacy entry-point cutover are verified together. It must not be used to introduce competing production flows.

Current limitations are intentional fail-closed gaps, not accepted functionality: no verified base coordinates/spatial index yet (radius publication blocked); no nearest/availability/calculated-price sort or universal comparison yet; no automated conditional supplements/base travel/hourly quoting (publication blocked for unsupported pricing); no automatic non-running/damaged-vehicle quote; working-day check is not a capacity reservation; no final address/vehicle registration/booking/payment UI; no delegated staff service management; no native implementation/cutover. Business name ordering is explicit, not described as a recommendation ranking. Full account-signed-in staging acceptance still outstanding.

Navigation changes implemented behind flags: replace transport/inspection landing content in place, improve the shared profile in place, one-click inline service settings shortcut in Partner, reuse retail filter panel with an accessible service label. Existing legacy links/history/API remain intact. Source-level classification of the 468 references and cross-channel activation remain open; no claim of zero broken/conflicting production links.

Verification records will be appended after the new test runs and rendered checks complete. The knowledge source manifest was refreshed after reviewing the changed schema and Partner page: existing caravan/listing facts and currently-live Partner workflow remain unchanged with flags disabled.

### Source navigation classification completed

All 468 baseline occurrences across 135 files now have stable NAV IDs, current function/route/location/roles, KEEP/IMPROVE/REPLACE/MERGE/REDIRECT/RETIRE action, conflict/duplicate markers, proposed replacement and compatibility conditions in `navigation-references.json` and `navigation-plan.csv`. These occurrences include imports, API calls and app-association allowlists; they are **not 468 distinct customer links**. The plan retains dealer auction bidding and all legacy financial/completion URLs, distinguishes new-job creation from old-job lifecycle APIs, and includes assistant guidance, notification/email links and native handlers. This completes source-level planning, not runtime link/cutover verification. No live links were retired.
