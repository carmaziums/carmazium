# Customizable business dashboard — 2 December 2026

Continuation of parent #1046 / draft PR #1057. Reviewed all five pages of the director's customizable dashboard PDF. This increment extends the existing dashboard card catalog, preference helpers and administration card appearance. It does not create another account, business profile, dashboard URL or financial ledger.

## Implementation

- One generated card registry for web, native and backend. Existing dealer IDs are retained. Server-authorised cards use the current shared business and staff permissions; a saved layout cannot grant access.
- The existing admin pastel card shell is extracted and reused. Business cards have six controlled themes, compact/standard/wide sizes, selected metrics, show/hide, remove/add, keyboard/touch Earlier/Later controls, reset, Save/Cancel and unsaved-change protection.
- Layouts use existing `User.preferences.businessDashboardLayouts[sharedBusinessId]`, per signed-in user, schema version 2, with a revision check and PostgreSQL row lock. Updates preserve unrelated preferences and other business layouts. Generic profile preference updates merge atomically and ignore this reserved key, preserving compatibility with older clients that submit their whole preference object.
- Web and native share their parser and authenticated load/save hook. Previous device-only order/visibility can be explicitly imported without overwriting it. Focus/app-resume refresh respects unsaved edits; concurrent saves return a conflict rather than overwriting the other device.
- Dealer-only, provider-only and combined businesses share the renderer. Existing `/dashboard/dealer` and `/dashboard/service` remain the entry points; My Services goes to the existing setup section. Native cards open existing native screens/tabs.
- Important verification, insurance, failed-payment and dispute alerts are outside the customizable grid. Existing dealer attention alerts remain. Expired provider eligibility does not remove an owner's access to historical work.
- Only visible cards' selected metrics are queried; a metric failure says Unavailable, not zero. GBP service amounts come from retained payment records, excluding refunded/reversed/disputed rows. Released transfers are explicitly not bank-confirmed payouts. No invented earnings, reviews or availability.

## Navigation and rollout

| Existing destination | Change behind rollout flag | Preserved |
| --- | --- | --- |
| Dealer dashboard | Same page; unified configurable cards; duplicate Provider Dashboard shortcut suppressed | Dealer attention panel, existing permissions, auctions and inventory |
| Provider overview | Same page, same unified card component | Assigned work and existing setup destinations |
| Business service configuration | My Services goes directly to existing service settings | One shared identity and KYC |
| Admin dashboard | Uses extracted existing card shell | Existing admin-only metrics and account-saved card selection |
| Service jobs | Existing assigned-work destination | Historical terms and obligations; this dashboard change is not a service-bidding cutover |

Defaults remain off: `BUSINESS_DASHBOARD_ENABLED`, `NEXT_PUBLIC_BUSINESS_DASHBOARD_ENABLED`, `EXPO_PUBLIC_BUSINESS_DASHBOARD_ENABLED`. All three must be coordinated in an isolated test/staging environment before rollout. No production flag was changed. Older clients retain their existing layout and APIs. No schema migration is required. Rollback disables the flags while preserving the additive JSON preferences.

## Verification ledger

Implementation commits on PR #1057: `9962c7454496abc7f890d5e9e4f890e0c5e53a5e`, then focus/navigation/financial-range refinement `a5e1af34247c3ee9d5e771c7a14239f0fec68614`.

| Evidence | Result | Scope |
| --- | --- | --- |
| Full backend Jest suite | 2,510 passed, 116 skipped; 199 passed suites | Local equivalent source of a5e1af34; PostgreSQL suites are explicitly skipped here |
| Dashboard-focused backend suite | 30 passed | Ownership, staff, expiry, hidden queries, alerts, money labels/range, conflict handling and legacy dashboard regression |
| Client registry/preference/navigation suite | 29 passed | Existing route reuse, native destinations, old preferences and shared parser/hook |
| Web / backend / native TypeScript | Passed | No app build submission or device acceptance implied |
| Chrome desktop interaction | 14 assertions passed | Colour, size, metric, move, remove/add, hide/save, cancel, all-hidden alerts, reset, overflow; isolated API |
| Real keyboard events | Passed | Enter opens editor and reorders a card; focus remains on move control |
| Editor focus | Passed | Opening focuses Save; Cancel returns focus to Customise |
| Mobile web | Passed at 390px | One column, no horizontal overflow; Save/Cancel/Reset touch targets 52px high |
| Doubled text size | Passed at 390px | Root font size doubled; no horizontal overflow (not a full assistive-technology audit) |
| Stale save UI | Passed | Simulated second-client revision produces a visible conflict; draft remains; Cancel/Refresh recovers |
| PostgreSQL concurrency | Added, execution pending | Four disposable PostgreSQL tests in existing CI: competing saves, profile/layout races, reserved key and reset preservation |
| Current-head GitHub Actions | Not yet verified | Only Vercel Preview Comments returned for a5e1af34 at check time; earlier green runs are not claimed for this head |

Commands: `cd backend && npm test -- --runInBand`; `node --test scripts/test-business-dashboard.test.mjs scripts/test-dashboard-card-parity.test.mjs scripts/test-dealer-dashboard-navigation.test.mjs scripts/test-product-navigation-parity.test.mjs`; TypeScript `--noEmit --incremental false` for web, backend and native projects. Knowledge-source review/fingerprints updated with an explicit default-off rollout explanation.

### Actual laptop Chrome captures

All images visibly identify the isolated synthetic fixture. The temporary fixture route is untracked and never committed; the opt-in QA script creates it only locally. No test credentials or private documents are in these images.

- [Desktop dashboard](evidence/dashboard-desktop-default.png)
- [Desktop editor](evidence/dashboard-desktop-editor.png)
- [Mobile dashboard](evidence/dashboard-mobile-default.png)
- [Mobile editor](evidence/dashboard-mobile-editor.png)

The fixture uses “Example” rather than invented financial totals. Its in-memory API is not evidence of authenticated database persistence. Actual touch-event automation did not produce a verified result; native touch and real-device acceptance remain outstanding. Keyboard events, button interaction, responsive layout and visible controls were verified separately.

## Remaining release evidence

Actual authenticated dealer-only, provider-only and mixed-account journeys on staging, real-device native interaction, accessibility/screen-reader checks, genuine metric reconciliation and supported app rollout remain release gates. Local synthetic screenshots prove rendering and interaction only. They do not prove account authentication, live data, quotations, payments or commercial operation.

No production deployment, production database change, live payment activation, store submission or additional expenditure is part of this increment. Full Trade Exchange weighted end-to-end acceptance is not advanced merely because these component checks pass.

## Programme tracking

Backend implementation: gated endpoint, registry, real scoped metrics, conflict-safe preference writes and tests implemented. Frontend: shared card shell and web editor implemented and rendered. Native: equivalent component/shared hook implemented and typechecked, not device-verified. Database: no migration needed; real PostgreSQL concurrency acceptance pending. Signed-in staging: not established for this increment. Payments and production readiness: unchanged, inactive. Live links retired: none; the duplicate provider shortcut is suppressed only behind the dashboard rollout flag.

Weighted full-journey acceptance remains the parent issue's **0% verified baseline**, not an estimate of code completion. This increment supplies component evidence; it does not satisfy the still-unverified commercial journey gates. Additional expenditure initiated: **£0**.
