# Signed-device readiness — 23 December 2026

Scope: #1054 final cross-market/native journey; #1055 desktop/mobile/signed-device and accessibility gates. No partial acceptance or score change.

## Exact candidate and build boundary

- Stream parent c855e6ae7c5289c18fcbc4dd4a8ba84c4f70ea30; Director integrated 4446fec1c30e70bd9094ee15cf99bdb15dd487d2; feature remains 659bd769f6e99d20a49516fd96054efd24647fae. Remote refs confirmed. Director's 11:00 UK checkpoint integrates native field lock; Engine and Payments reconciliation remains open.
- Exported exact candidate guard scripts, workflow, package/manifest and plugin files into a separate temporary directory without editing Director's worktree. Ran node --test scripts/test-normal-app-qa-build.test.mjs using the specialist's installed dependencies: 60/60, zero skipped, exit 0. Specialist source also passed 60/60; overlapping checks, not 120 unique tests.
- Actual candidate's validateNormalQaDispatch rejected refs/heads/work/tradexchange-integration-20261222 with equal exact candidate/expected SHA: "Normal QA requires manual dispatch of the approved branch." The feature ref passes the pure dispatch check but still points at older source. The guard is working as designed. Do not substitute the older feature artifact, spoof the ref, change the allowlist, or use the read-only preview as authenticated acceptance.
- The existing Android standalone QA workflow defaults to read-only; normal-loopback requires manual dispatch of the approved feature branch and full expected SHA. It produces a separate uk.carmazium.qa debug-signed bundled APK with OTA/app links/push/native Stripe disabled and loopback API 3110. No workflow dispatched, APK generated/installed, emulator launched, or real login performed. BlueStacks tools present; no active HD-Player/HD-Adb or listener on 3110 at inspection. Availability is not ownership; recheck before use. No iPhone connection verified.
- Director's visual-redesign-20261222-v2/report.json reports six offline synthetic legacy/marketplace viewport passes with loaded photography and no overflow. That evidence is untracked in Director workspace; no independent new render or visual approval here.

## Handoff to Director

Only once Engine and Payments are reconciled and the exact candidate is approved for QA, advance the existing approved feature ref through the Director's non-destructive reviewed integration procedure, then dispatch the existing standalone QA workflow in normal-loopback mode with the full new feature SHA. If that ref cannot safely advance, Director must explicitly review a narrowly scoped QA authorization change; no specialist guard changes. Check free build allowance before dispatch. Verify artifact SHA, debug certificate, package, embedded full source SHA, API origin and network/OTA safeguards before installation. Use an exclusive synthetic host/device window; never replace production package or authenticate real accounts. Preserve existing test resources. Keep payment and real routing disabled unless separately approved isolated sandbox coordination is available.

## Acceptance capture matrix (not yet executed)

For each exact candidate and corresponding approved isolated backend, record build hash, backend SHA, synthetic account role, category, entry point, selected workspace, device/OS, font scale and appearance. Capture screenshots or recording and before/after server identifiers where authorized; redact tokens and personal information.

1. Web, Android and iPhone: enter from won auction, retail purchase and standalone service directory; verify correct vehicle/context and back navigation, no legacy bidding, no duplicate booking; verify all four categories including one-location inspection.
2. Find/compare/calculate: real server response in approved isolated host; quote revision/expiry, address changes, price/charge itemization, saved provider and rating refresh. No false inventory or provider metrics. Locked controls must not open or accept late callbacks.
3. Sign in, restart, and exercise Personal/Work owner/staff boundaries with explicit grants; denied access stays denied and context cannot cross accounts. Coordinate any actual payment/lifecycle/push testing with Director and owning stream; component tests alone do not close the journey.
4. Light/dark, 100% and enlarged text, keyboard, TalkBack and VoiceOver: verify control names, focus, disabled state, capacity announcements, price disclosure, no clipping or obscured actions. Physical iPhone/Android acceptance remains distinct from emulator or browser.
5. Owner reviews the final actual screenshots for cinematic imagery, red-X brand, independent categories, provider cards, comparison/calculator and booking; record explicit visual acceptance. No production release before required approval. Performance/SEO and monitored cutover remain separate gates.

No production change, spending, payment, store submission, integration edit or formal acceptance credit. Master register score remains Director-owned.
