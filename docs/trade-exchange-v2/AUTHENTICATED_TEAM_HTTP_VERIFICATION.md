# Authenticated capability and staff HTTP verification

Date: 4 December 2026 (Europe/London). Continues existing draft #1061 from `0beb65b599ecb3c7869c0463dd2ab5e45b38b360`.

## What was verified

Two distinct existing authorised test accounts successfully signed in to the existing Supabase project. Their actual bearer tokens passed the application AuthService and SessionAuthGuard. No authentication guard was mocked in the network run.

The existing TradeTeamController and ServicesController ran with the actual workspace middleware, partner-agreement guard, DTO validation and services against disposable local PostgreSQL. Three acceptance scenarios passed:

1. **Capability applications:** anonymous/invalid-token denial; staff, personal and unrelated workspace denial; closed finance/warranty/invalid-category denial; one shared provider extension for delivery and inspection; unchanged core KYC/account roles; idempotent applications without duplicate notices; suspension denial; rejected application resubmission with cleared old service-verification expiry.
2. **Staff permissions:** owner-only grants; string booleans and unknown fields rejected; no grant to unrelated accounts; job-management permission required; pending/suspended capability and disallowed-category denial; employer scope required even when the staff member owns a separate business; permitted start records the authenticated local staff projection and employer provider identity; completion denied without permission; immediate permission and membership revocation.
3. **Business agreement:** when existing enforcement controls are enabled solely in the test process, an unsigned new application is denied before a capability is created. No legal acceptance was manufactured.

The same three scenarios also passed using synthetic signed sessions, and that mode is included in the existing PostgreSQL CI job. The real Supabase run is explicitly opt-in and never runs with CI fixtures as if they were real accounts. These are overlapping executions of three scenarios, not six independent tests.

[Sanitized network results](evidence/team-authenticated-http.json). Test source: `backend/src/services/trade-team.http.integration.spec.ts`.

## Isolation and preservation

- Only `carmazium_damage_qa` on laptop loopback port 5432 was used. Each complete scenario runs in an interactive transaction that is deliberately rolled back. Post-run checks confirm that neither temporary identity projection remains.
- The existing AuthService email fallback maps each real authenticated account to a fresh disposable local user. The suite refuses to run if a retained local account already uses either real identity/email.
- Business records, core KYC, owner/staff roles, membership, permissions, capability decisions and PAID job states are explicitly synthetic local fixtures. This does not verify production membership or actual payment eligibility.
- Shared business/KYC identity and account roles are checked unchanged. The staff member gains no contractor profile or payout identity.
- Notifications/email are stubbed in the isolated host; no message was sent. No Stripe, private-storage or Google traffic was required.
- Passwords/tokens remained in process memory. Only public anonymous app configuration was read. Temporary sign-in sessions were signed out with local scope, preserving other devices and existing browser sessions.
- No production account/profile, permission, schema, bucket policy or configuration was changed. Preserved stage/history databases and original application identities were untouched.

## Remaining acceptance

This supersedes the claim that all staff HTTP authorization evidence uses synthetic login sessions. It is **actual account authentication with local synthetic role projections**, not a browser/native staff journey or a physical-device test.

Full authenticated capability onboarding UI, staff UI and completion-evidence/code journeys, full native continuity and physical devices remain open. No compound criterion is newly credited: **53.79% verified weighted component acceptance / 46.21% remaining**; #1051 6/7, #1052 4/7, #1053 uncredited.

No production migration, deployment, marketplace/payment activation or store release. Exact-head CI results are recorded in the existing PR/tracker.


## Staff-panel readability continuation

The existing web TradeExchangeTeamAccess component used pale status/error text in both themes and reduced disabled controls to 40% opacity. It now uses darker text in light mode and lighter text in dark mode, retains full opacity for disabled controls, explains their prerequisites, enlarges small status labels and wraps status headers. Permission labels and actions have at least 48 px touch height. Error/success messages expose alert/status roles. The historical canQuote field is preserved and labelled Legacy quotes, with an explicit older-request explanation; no new bidding or navigation path is introduced.

Actual Chrome checks of the server-rendered component, shared Button and application CSS passed **12 combinations**: light/dark, 320/390/1440 px, and busy/suspended-rejected states. The 320 px checks used 130% text. Every sampled text contrast was at least **5.28:1**; no faded labels, controls below 48 px or horizontal document overflow were found. Four 390 px screenshots and [measured results](evidence/team-access-readability.json) are saved. These are isolated synthetic component states, not authenticated interactive UI or native-device acceptance. Light and dark blocked-state screenshots were visually inspected.

Web TypeScript passed after regenerating current Next route types and clearing stale generated development types that referred to a previously removed local QA page. No source page was removed. Four existing dashboard regression checks and 118 reviewed knowledge fingerprints passed. This readability correction adds no compound-gate credit.
