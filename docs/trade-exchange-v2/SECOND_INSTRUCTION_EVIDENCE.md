# Second development instruction — evidence checkpoint, 2 December 2026

Parent [#1046](https://github.com/carmaziums/carmazium/issues/1046), draft [PR #1057](https://github.com/carmaziums/carmazium/pull/1057). Core implementation commit `29ecc412b44e41a087b3a151f5d7a1d75300f906`.

## Implementation and verification are separate

| Area | Implemented / verified at this checkpoint | Still required |
|---|---|---|
| Backend | Explicit publish/pause events; shared identity/current KYC/capability gates; eligible provider API; server-side postcode/package estimates; private immutable snapshots; owner and stale-revision protection | Spatial indexes, advanced pricing applicability, full addresses, capacity reservation, booking/completion state machine |
| Frontend | Existing Partner dashboard service editor; existing category pages become grid/list marketplace behind flag; shared-profile service sections/calculator; four direct categories on existing overview; retail responsive filter component reused | Complete sorting/comparison, delegated staff controls, booking/payment screens, real signed-in acceptance |
| Database | Two additive migrations replayed in disposable PostgreSQL; append-only revisions/publications/quotes; synthetic full-database backup restored, matching row checksums, RLS and all three immutability triggers | Production execution identity/backup/restore approval, staging rehearsal with representative permitted data; no production migration applied |
| Browser | Actual laptop Chrome rendered local components, desktop and 390px mobile; edited/saved minimum, blocked publication, canonical card link, mobile filters, no-results state, routing failure and itemised estimate display | Authenticated authorised-account journeys against the deployed staging API; the fixture is **not** authentication/backend/road-routing proof |
| Applications | Existing parity and release checks pass on implementation commit | No new native screens or physical Android/iPhone/Windows acceptance; no release/store changes |
| Payments | Exact 9%/91% splits exercised, including £200 → £18 / £182 | Stripe sandbox checkout/webhooks/refunds/payouts, real fee/VAT/liability economics and separate live activation |
| Production | Flags absent/off; PR unmerged; legacy jobs and routes intact | Coordinated accepted cutover, monitoring and rollback; no commercially operational replacement yet |

## Automated evidence

For implementation commit `29ecc412b44e41a087b3a151f5d7a1d75300f906`:

- Backend CI [run 46904089796](https://github.com/carmaziums/carmazium/actions/runs/46904089796): **2,480 passed, 109 skipped**, 197 passed / 16 skipped suites; TypeScript and build (561 files) passed. Runtime-image compatibility/security passed. Production deployment and paid model evaluation skipped.
- Disposable PostgreSQL job **143541370736**: **105 tests, 15 suites passed**, including 10 draft/publication/snapshot integration tests. Backup/restore step passed with row/checksum + RLS matches for all three marketplace tables and three restored immutability triggers.
- Release Certification, One Product Parity, Web Listing typecheck, Approved Auction Conversions, Backend Chat, SimpleDMS readiness and TradeXchange Provider Workflow Guards also passed.
- Local frontend/backend TypeScript and Prisma validation passed. All 104 focused marketplace tests passed; knowledge fingerprints reviewed. An initial full local command was run from the repository root and an existing health test could not locate backend/fly.toml; rerunning that test from backend passed. Current CI full run above is the authoritative clean result.
- Routing tests use mocked road responses. No billable routing request or real payment was made.

## Actual laptop browser observations

Environment: dedicated local Chrome profile, Next development server bound to 127.0.0.1:4300 and synthetic API bound to 127.0.0.1:4310. Existing CarMazium React components and styles rendered. Real account passwords, cookies and tokens were not used or inspected. Fixture route exists only while the explicit local QA script runs and must not be committed/deployed. The script refuses to replace an existing fixture route and uses an explicit local opt-in.

Observed:

1. Edited minimum from £50.00 to £75.00; Save returned/displayed revision 2. This verifies the form/API contract with a fixture, not real database persistence (covered separately by PostgreSQL tests).
2. Publication-readiness fixture returned a service-verification blocker; Publish remained disabled.
3. Provider card reused the fixture's shared identity, showed £1.25/mile and saved £75 minimum, and linked to `/profile/qa-business#service-delivery`.
4. At 390px width, the existing responsive filter component opened with accessible label “Service provider filters”; applying a London collection postcode showed the no-eligible-providers state and closed the dialog. Document width did not exceed viewport width.
5. Profile calculator accepted Point A/Point B, vehicle type/condition and service date; a routing 503 showed a clear no-booking/no-payment error. No checkout action appeared.
6. A deliberately synthetic success response verified the price UI: 50 mock miles, £62.50 service charge + £12.50 minimum adjustment = £75.00. Screenshot attribution says “Synthetic test route”; this is NOT real Birmingham-to-London mileage. The actual server pricing/snapshot orchestration is covered independently by unit/integration tests.
7. Desktop and mobile screenshots captured directly from Chrome. The initial emulation session did not persist between tool connections; the harness was corrected and the mobile images recaptured at an observed 390px width. Only the corrected captures are evidence.

Screenshots in `evidence/`:

- `settings-desktop-fixture.png`
- `marketplace-desktop-fixture.png`, `marketplace-mobile-fixture.png`
- `coverage-empty-mobile-fixture.png`
- `calculator-desktop-fixture.png`, `calculator-mobile-fixture.png` (routing error)
- `estimate-desktop-fixture.png`, `estimate-mobile-fixture.png` (synthetic price display)

Full-page captures include the existing global footer; fixture store-availability labels are not live store-status evidence. The fixture navigation labels are testing controls, not new production dashboards.

## Navigation and acceptance

All 468 baseline source references now have a before/after classification and compatibility plan in `navigation-plan.csv` / `navigation-references.json`: **249 KEEP, 120 IMPROVE, 47 REPLACE, 26 MERGE, 21 REDIRECT, 5 RETIRE**. This is source planning, not 468 runtime link tests. New-job creation is distinguished from old-job lifecycle/payment/notification paths. Dealer vehicle-auction bidding is retained.

Existing routes are improved in place; no new production public page or business identity is created. In the gated implementation the provider settings shortcut is one click within Partner; a provider card links directly to its shared service section. The homepage category goes straight to its existing marketplace route. Whole-platform before/after click counts remain to verify in signed-in staging/native journeys.

**Weighted overall final-acceptance score remains 0% under the established conservative complete-journey gates.** All nine weighted areas retain incomplete final criteria; code, independent component tests and the synthetic UI demonstration are recorded separately above and are not counted as completed end-to-end customer/provider acceptance. This is not an assertion that engineering progress is zero. No code-volume or time-based percentage is substituted.

Outstanding activation dependencies: routing budget/licence/retention decision; actual approved service evidence/configuration; Stripe sandbox and payment economics/VAT approval; staging and physical application access/evidence. Remaining ordinary engineering (booking/capacity, spatial search, comparison, native parity and full cutover) is still required independently of these dependencies.

Additional expenditure initiated: **£0**. No production deployment, production migration, live-payment activation, account merge, history deletion or app-store change.

The canonical profile URL initially returned 404 in the local fixture because that fixture did not implement the existing profile-read API. This was a test-harness limitation, not a production API observation. The fixture was extended to serve an explicitly synthetic public profile and empty reviews so the actual canonical page can be exercised; real signed-in acceptance remains unverified.
