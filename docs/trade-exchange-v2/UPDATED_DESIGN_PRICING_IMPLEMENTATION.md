# Updated design and pricing — 2 December 2026

Reviewed all six rendered pages and extracted text of the director's updated PDF. This is a targeted correction to PR #1057, under #1046, not a release approval.

## Implemented changes

| Reference | Implementation | Verification boundary |
| --- | --- | --- |
| 1, 6: aligned results / ordinary scrolling | Results toolbar inside the results column, aligned with the filter panel. Removed repeated recruitment banner. Opt-in ordinary desktop page scrolling in the existing ResponsiveFilterPanel; mobile drawer remains scrollable. Same-tab search/view/scroll context preserved. | Browser evidence recorded separately; verified geographical coordinates and radius/availability sorting remain outstanding. Unsupported controls are not presented as working. |
| 2: consolidated calculator | One calculator on the existing shared profile. Transportation selector contains published offers only; inspection has its own service tab and one location. Existing category deep links select the correct service. Inputs retained; stale estimates invalidated and recalculated on eligible service changes; request sequencing rejects late responses. | Estimates still require authoritative API eligibility/coverage checks. No capacity/checkout claim. |
| 3: shared provider settings | Transportation and inspection within the existing manager. Shared transport defaults and explicit field-group overrides; legacy differences preserved during adoption. All three effective transport revisions saved atomically with per-category optimistic concurrency. | Uses the existing private append-only JSON configuration table. No new identity, profile, KYC or database table. Publication stays explicit and independently checked. Shared resource reservation remains a booking implementation requirement. |
| 4: minimum / call-out | Existing calculation retained: max(minimum, base + mileage), before configured adjustments/tax. Labels distinguish minimum booking charge from additional call-out. Default illustrative preview uses two miles. | £50 floor / £1.25 rate => £50 at two miles. £50 call-out + £1.25/mile => £52.50. Integer pence and half-up commission preserved. |
| 5: inspection | Separate inspection tab using the same profile, published package price and one vehicle postcode. | Travel supplements require verified operating coordinates and approved routing support; not fabricated. |

## Versioning and compatibility

The delivery draft stores an optional `transportSettings` editing recipe (shared defaults and explicit overrides). Each transport category also stores its fully resolved effective configuration in its existing immutable revision. Published revisions and quotations never follow a mutable default. Shared saves lock the existing capability, check all three revision numbers, then insert all three revisions in one transaction. Old clients cannot individually change grouped transport drafts; they receive a conflict instructing them to use shared settings. Legacy ungrouped drafts and inspection continue using the existing endpoint.

Overrides apply to explicit groups: pricing, collection coverage, destination coverage, supported vehicles, availability and description. An explicit pricing override includes its minimum, call-out, tax and supplements; the UI offers reset to shared. No verification, insurance approval, identity or publication state can be supplied in overrides. No existing record is deleted or rewritten.

## Verification

Local focused tests: 120 backend tests passed; 13 PostgreSQL tests skipped locally pending disposable CI execution. Six frontend configuration/math tests passed. Web/backend TypeScript checks and 98 knowledge fingerprints passed. Added database cases for atomic saves, outsider denial, stale revisions, concurrent requests and immutable published prices.

Browser verification and CI results must be recorded with the actual pushed commit. Local synthetic fixtures are useful layout/interaction evidence only, not real-account or end-to-end acceptance.

## Outstanding activation gates

Real signed-in journeys, verified location search, shared capacity reservation, full-address quotation acceptance, bookings/completion, sandbox marketplace payment/refund/payout verification, commercial/VAT approval, native application parity and release/rollback acceptance remain incomplete. Flags remain off by default. No production migration, deployment, new paid service or live payment activation is authorized by this change. No overall completion increase is claimed from isolated code or fixture tests.

## Recorded evidence

Source PDF SHA-256: b119d2d933ad38bc16b4adf6d445d0aa22365257e4826c4c0b62857e2f91c39b.

Implementation commits: 8238563608cf3a2b00ada463b59fbd16c6877b6e (targeted corrections), 3d077cbb (ordinary desktop overflow), 5f0e94da20458cdb540aa13281d09905e3620b20 (restore position after results). The approved photographic homepage files were unchanged.

CI at 82385636: all checks completed successfully or were intentionally skipped. Backend job 143609531257: 2,496 passed / 112 skipped. Disposable PostgreSQL job 143609531795: 108 passed, with restored row counts/checksums, RLS and immutable triggers verified. Production deployment and store signing were skipped. Later layout-only commits are subject to their own final checks.

Actual laptop Chrome fixture observations:
- Shared form saved delivery 125p/mile, collection 125p/mile and recovery override 175p/mile, each with 5,000p minimum. Saved shared recipe present; publication remained blocked.
- Exactly one calculator form on the shared profile. Delivery -> collection preserved both postcodes, vehicle and condition. Date remained optional.
- Mocked two-mile road response rendered £2.50 mileage + £47.50 minimum adjustment = £50. No checkout action.
- Changing to recovery triggered a fresh API request. Fixture routing failure cleared the old price; no straight-line substitute or payment.
- Inspection tab had exactly one form and one postcode field, retaining the vehicle location.
- Desktop filter panel and result toolbar both started at y=313.33px. Sidebar content height equalled scroll height; no independent desktop scroll area.
- Mobile drawer at 390x844 and 390x600: Apply visible after scrolling, no horizontal overflow. At 600px height the form had 509px client height / 687px content height.
- A browser-back test initially exposed intermediate scroll-position persistence. Fixed in 5f0e94da. Retest retained name=Synthetic, list view and exactly y=350 before/after the shared profile.
- Fixture hydration was awaited before final screenshots. Earlier captures of loading states/wrong sections were replaced, not accepted as evidence.

Screenshots in evidence/ (all synthetic UI, not authenticated acceptance):
- updated-shared-settings-desktop-fixture.png
- updated-transport-calculator-desktop-fixture.png
- updated-transport-calculator-mobile-fixture.png
- updated-inspection-calculator-mobile-fixture.png
- updated-results-desktop-fixture.png
- updated-results-mobile-fixture.png
- updated-mobile-filters-fixture.png
- updated-short-mobile-filters-fixture.png

No production configuration or historical records changed. Additional expenditure £0. Overall weighted verified end-to-end completion remains at the existing conservative 0% acceptance baseline; this is not a measure of code delivered. Native application implementation, signed-in staging acceptance and payment activation readiness have not advanced in this tranche.
