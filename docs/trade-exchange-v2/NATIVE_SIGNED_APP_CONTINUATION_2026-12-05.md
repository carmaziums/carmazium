# Signed native application continuation — 5 December 2026

This supersedes the laptop/build-pending section of CONTINUATION_PROVIDER_FEES_AND_QA_2026-12-05.md. Existing draft PR #1061 remains the workstream; the full remaining acceptance scope remains active. Component verification stays 63.21%, not production readiness.

## Signed build and installed application

- Workflow 47510275247 (run 168) succeeded at source `7b61a334162d351e2e26e48e71a686cfa9b295cb`; artifact 15928604910. Its compiled APK isolation guard passed. Automatic emulator job was skipped; the following device evidence is separate.
- ZIP SHA256 `defcbd946aafcb4019f0bdea48b37c0b65cff73d710faab072aedcceaa27ce4e`.
- APK SHA256 `540ec451d3b5e4c31ef312848589c521bab42d89dfbbeec4992f58932174b319`.
- Signing certificate SHA256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`.
- Installed `uk.carmazium.qa` successfully on the authorised laptop emulator. Existing `uk.carmazium.app` remained at its original package path. QA uses bundled JS, loopback API3110, disabled OTA, no production app links, and disabled native Stripe SDK.
- Observed normal cold launch, visible authorised owner login, dashboard, navigation menu, TradeXchange > Vehicle Transport, and the comparison screen. These observations do not complete booking/payment acceptance.

## Exact backend and isolated data

The backend was built successfully (668 files) from git archive 7b61a334, using dependencies whose normalized lockfile/schema matched. Only the existing disposable `carmazium_native_normal_app_qa_20261205` database was used. The reviewed Saved Providers migration was applied there: users 4, jobs 4, payments 0 remained unchanged. Existing staff permission revocation state was preserved.

The initial exact-source host omitted saved-provider routes despite the launch flag. Reviewed host changes were committed as `5a795bb91ef35b36ae2edc078370443cc393b41d`; 44 host boundary tests passed. That host script alone was overlaid onto the archived backend, with all application controllers unchanged. Saved routes require explicit opt-in and real actor authentication. Public-profile reads remain disabled in this running session; their separately tested option requires prepared canonical identities. Money routes remain unavailable.

## Real device defect and correction

After the route correction, the installed app displayed `Invalid saved provider filters.` The React Native whatwg-fetch implementation appends a timestamp `_` query parameter when passed `cache: no-store` or `no-cache`. A regression using the installed fetch implementation reproduced the altered URL before the fix.

The native API client now expresses these policies through Cache-Control and Pragma request headers and removes the polyfill cache option. Strict server query validation and private/no-store response headers remain intact. Authentication, actor/workspace checks, mutation bodies, and other cache options are preserved. The regression covers both private saved-provider reads, both cache policies, conflicting caller headers, and mutation/ordinary-request preservation. All 89 targeted workspace, saved-provider, route-deadline and auth-recovery tests passed. A new signed build and device retest are required before crediting save/reopen/account-isolation acceptance.

## Remaining work and operational state

- Full scope continues: staff permission journeys, Personal/Work isolation, provider setup/publication, shared profiles/ratings, saved providers, pricing/geography/operating bases, booking/checkout, canonical provider-paid fees, refunds/liability, payouts/disputes, responsive readability and release/store checks.
- Provider pays processing fees as well as 9% commission, and retained fees on refunds. The existing versioned calculator is still not wired into settlement, accepted policy persistence, canonical receipts or liability recovery.
- Stripe read-only inspection reached card details but did not establish the contracted processing/Connect rate. The displayed minimum card charge is not a processing fee. The owned inspection tab was closed; the original sandbox tab remains.
- Apple/Microsoft release status remains unconfirmed. No production deployment, payment activation, customer transaction, app-store upload or production package replacement occurred.
- Preserve unrelated unfinished checkout harness, release-web evidence and screenshots. Do not reset the worktree. The current installed APK predates the native cache fix; do not report the Saved Providers journey as passed yet.

## Native appearance and CI follow-up

The installed QA app retained the authenticated synthetic owner session after its normal appearance restart into dark mode. The actual dashboard screenshot exposed small active bottom-navigation text at approximately 3.016:1 against its dark background (4.382:1 on light). The source now uses the dedicated tabActive token with existing lighter red in dark mode and deeper red in light mode, approximately 4.778:1 and 5.647:1 respectively. Personal, administrator and general/dealer bottom bars use that token for active labels/icons/indicators. Brand button fills and inactive labels remain unchanged. The actual three StyleSheet definitions pass 4.5:1 small-text checks in both real palettes. All 28 workspace/cache/navigation tests and native TypeScript passed. These 28 overlap the earlier 89; do not add the counts. Device verification of the corrected colours remains pending the new binary.

The 4520d2e CI run revealed one backend failure in each of Backend CI and Release Certification: the knowledge-source fingerprint required review after apiClient changed. The remaining 3,750 backend tests passed in each run, with 646 skipped; skipped tests are not acceptance. Reviewed the associated service/workspace and dashboard facts: cache transport and tab contrast change no authority, policy or customer navigation facts. Refresh the two reviewed source fingerprints without weakening the drift guard. A fresh CI run is required; the old failure is not reported as a pass.

## Provider overview correction and current build

All 13 PR workflows passed on `1ec256062b716e0f0088165aac69982bffa3794e`. Signed QA workflow 47517741424 also succeeded at that source; its device retest is pending. Backend deployment remains skipped.

Normal signed-app navigation exposed competitive Find jobs/quote marketing on the provider overview even though My Work already supported fixed-price mode. The overview now respects the existing marketplace flag: it loads assigned work without requesting the competitive feed, counts only active requests awaiting provider confirmation, and offers service setup, pricing, messages and existing work. It explains the approved provider-paid processing and retained-refund fee policy while preserving historical amounts. Flag-off legacy navigation remains supported. No new permissions or payment capability are enabled.

Validation: all five provider-overview test groups passed, including the existing iOS width/font-scale/account matrix; 61 parity/navigation/legacy-retirement regressions passed; product parity and native TypeScript passed. The reviewed overview source fingerprint was updated and all 136 knowledge sources passed drift validation. These are component checks, not completion of the normal signed-app provider or staff journeys. The successfully built 1ec256062 binary predates this overview correction and cannot validate it. Component verification remains 63.21%.
