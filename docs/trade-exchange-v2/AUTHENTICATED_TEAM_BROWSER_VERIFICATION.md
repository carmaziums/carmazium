# Authenticated browser team onboarding verification

Date: 4 December 2026 (Europe/London). Existing draft #1061; continues the request-lifecycle implementation and fixture correction through `69f443c9928ad33e82a19a1fef468d7d37a4167e`.

## Actual browser journey

The existing TradeExchangeTeamAccess component and shared Button ran interactively in laptop Chrome. An isolated login/HTTP adapter connected them to the actual Nest TradeTeamController, AuthService, SessionAuthGuard, workspace middleware, DTO validation and TradeTeamService.

Two distinct existing authorised Supabase accounts successfully signed in. Using the owner account through the rendered UI:

1. Delivery & Recovery application changed from Not applied to Pending.
2. Vehicle Inspection application changed from Not applied to Pending.
3. Delivery, View jobs and Manage job permissions were selected for the local staff projection and saved.
4. Refresh retained exactly those three permissions; inspection, chat, legacy quotes and completion stayed false.
5. A second account signed in and was denied owner-only setup. It could not apply or save permissions.

Independent SQL reads verified one provider extension shared by both capabilities, unchanged core KYC and no provider/payout identity created for staff. Both capabilities remained PENDING. This test did not approve either application.

[Application and permission evidence](evidence/team-browser-authenticated.json). Owner screenshots: [light desktop](evidence/team-browser-owner-light.png), [dark 390 px](evidence/team-browser-owner-dark-mobile.png).

## Defect found and corrected

The first denied-read check correctly blocked every write, but displayed fallback Not applied and Not connected labels despite having no verified team response. The web component now renders only an error and Refresh when team data is unavailable, avoiding invented capability or payout state.

A second actual sign-in run verified the correction: staff GET /services/team returned 403; the owner returned 200. The staff panel displayed the denial and Refresh, with no application/save controls or asserted capability/Connect status. Actual 390 px light/dark screenshots were visually checked; the measured Refresh height was 48 px, error text 14 px, and no horizontal overflow occurred.

[Final denial evidence](evidence/team-browser-denial.json), [light screenshot](evidence/team-browser-denied-light.png), [dark screenshot](evidence/team-browser-denied-dark.png).

The second run only exercised denial/recovery. It created no capability or provider extension, so its oneSharedProfile field is false (the check is count === 1); this is expected for that separate no-application scenario. The first application run's shared-profile check is true. Do not treat the second run as another completed application journey.

## Isolation and cleanup

- Only laptop loopback PostgreSQL carmazium_damage_qa was used. Each host refused remote/historical databases, missing explicit opt-in, invalid account allowlists, wrong Supabase project and missing UI assets.
- Business identity, KYC, membership, eligibility and account-role projections were synthetic local fixtures. Real authentication does not prove production staff membership.
- Every fixture write was inside an interactive transaction. Both hosts exited successfully, verified rollback and confirmed no temporary identity rows remained.
- Five temporary sign-in sessions across the two runs were signed out with local scope, preserving other existing sessions. Credentials/tokens remained in process memory and were not committed.
- Notifications were suppressed. No storage, Stripe, road-routing, production configuration/schema/account changes, deployment or store release occurred.
- The isolated browser tabs and host listeners were closed. The Windows Node CDP helper emitted a libuv assertion during its immediate exit after closing each owned tab; this occurred after successful host rollback/session cleanup. Final listener/tab checks confirmed closure. The temporary helper is not application code.

## Reproduction and regression coverage

- Build the current backend with npm run build from backend.
- Build the existing web development CSS; the fixture requires .next/dev/static/css/app/layout.css.
- Run node scripts/team-onboarding-browser-fixture.cjs. It builds the actual component with a login/HTTP adapter and records its temporary asset directory.
- Supply the existing authorised public Supabase configuration, local DATABASE_URL, TRADE_TEAM_UI_QA=1, two distinct existing test-account emails in TRADE_TEAM_UI_EMAILS, and TRADE_TEAM_UI_ASSETS in process environment. Never commit credentials.
- Run node backend/scripts/team-onboarding-qa-host.cjs and use http://127.0.0.1:3107. The host expires after 12 minutes and always rolls back. Finish verification and roll back records sanitized evidence when TRADE_TEAM_UI_EVIDENCE is supplied.
- Seven isolated-host guard tests passed. They are registered in Mobile Listing CI.
- The complete native/web rendered interaction command passed **462 tests**, including 20 team lifecycle/contract cases. This supersedes the earlier 460-test run and overlaps the dashboard/service subset; totals are not added.
- Web TypeScript, backend build, syntax/diff checks and all 118 reviewed knowledge fingerprints passed. Native runtime code is unchanged from the preceding fully green head.

## Remaining acceptance

This is actual authenticated browser component-to-HTTP/database evidence with an isolated login adapter. It does not exercise the complete production application authentication/navigation shell, document onboarding, administrator approval, real staff membership, staff job execution/completion, physical devices, native end-to-end continuity or commercial operation.

No whole compound criterion is newly credited: **53.79% verified weighted acceptance / 46.21% remaining**. #1051 remains 6/7, #1052 remains 4/7 and #1053 is uncredited. Production booking/payment activation and store release remain disabled.
