# Customizable business dashboard — 2 December 2026

Continuation of parent #1046 / draft PR #1057. Reviewed all five pages of the director's customizable dashboard PDF. This increment extends the existing dashboard card catalog, preference helpers and administration card appearance. It does not create another account, business profile, dashboard URL or financial ledger.

## Implementation

- One generated card registry for web, native and backend. Existing dealer IDs are retained. Server-authorised cards use the current shared business and staff permissions; a saved layout cannot grant access.
- The existing admin pastel card shell is extracted and reused. Business cards have six controlled themes, compact/standard/wide sizes, selected metrics, show/hide, remove/add, keyboard/touch Earlier/Later controls, reset, Save/Cancel and unsaved-change protection.
- Layouts use existing `User.preferences.businessDashboardLayouts[sharedBusinessId]`, per signed-in user, schema version 2, with a revision check and PostgreSQL row lock. Updates preserve unrelated preferences and other business layouts. Generic profile preference updates merge atomically and cannot overwrite this reserved key.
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

- Local dashboard/backend focused tests: 29 passed.
- Client registry, preference and navigation tests: 29 passed.
- Web, backend and native TypeScript: passed.
- Full backend regression, PostgreSQL concurrency tests and rendered screenshots: recorded in the subsequent evidence update, not inferred from the focused tests.
- Added disposable PostgreSQL tests for two simultaneous saves, concurrent profile updates, reset/preservation and reserved-key enforcement. These run in the existing PostgreSQL 17 CI job, never production.

## Remaining release evidence

Actual authenticated dealer-only, provider-only and mixed-account journeys on staging, real-device native interaction, accessibility/screen-reader checks, genuine metric reconciliation and supported app rollout remain release gates. Local synthetic screenshots prove rendering and interaction only. They do not prove account authentication, live data, quotations, payments or commercial operation.

No production deployment, production database change, live payment activation, store submission or additional expenditure is part of this increment. Full Trade Exchange weighted end-to-end acceptance is not advanced merely because these component checks pass.
