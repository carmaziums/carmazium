# Android emulator verification — 3 December 2026

Continues #1046 / #1052 / #1054 / #1055 through draft PR #1061. This is emulator evidence, not physical-device, store-release or commercial acceptance.

## Existing application and authorised accounts

Verified the connected BlueStacks Android 9 emulator on the director's laptop. The existing application remains `uk.carmazium.app`, version 1.0.2, build 142. Its package, data and identity were preserved.

- Existing release: authorised Pulse Cars test-account sign-in, dealer dashboard and provider dashboard navigation passed.
- Current branch (base 148bb2c2 plus this change) bundled in separately installed Expo Go SDK 54. The second authorised account signed in and could switch from dealer view to the personal dashboard. Its stored account role remains DEALER; this is not evidence from a newly created private account or a role conversion.
- Compact personal cards and mandatory alerts were visible. Normal session bootstrap was allowed; the current-source run used the existing `EXPO_PUBLIC_QA_READ_ONLY=1` guard against production transactions.
- Expo Go cannot establish remote-push acceptance. No installed production application was replaced, and no store build was submitted.

## Completion panel and corrections

The actual `CompletionEvidencePanel.tsx` and colour palette are copied byte-for-byte into a disposable Expo project. Only its API dependency is replaced by an in-memory fixture. No account credential or backend URL is copied. Component fetch attempts are blocked. Android DocumentPicker and React Native rendering are real; the upload response, code issuance, job state and proof are synthetic.

Initial functional checks passed, but the director correctly identified unreadable text in the first test host: a hard-coded dark host background conflicted with the component's default light palette. That initial visual state failed acceptance.

Corrections:

- The completion card owns an explicit theme-matched surface.
- Body/input text is 16 sp with 24 sp line spacing.
- Input and button outlines use a stronger palette colour.
- Disabled code controls retain readable text and explain the evidence requirement.
- Evidence selectors and buttons have at least 48 dp touch targets.
- The provider job ScrollView handles control taps while an input is focused.
- The fixture applies the palette before loading the component and matches its background, controls and status bar.

Visual checks cover light/dark palettes, default and 130% Android font scaling, and a 390 dp constrained component layout. The latter is a phone-width layout inside the emulator, not a claim that the emulator itself is a physical 390 dp phone. Long text wraps; lower controls can be reached by scrolling.

## Scoped functional results

- Customer code generation disabled without evidence; no provider upload controls on the customer panel.
- Actual Android file picker selected an owned synthetic PNG; native FormData carried its URI, filename and MIME type.
- Returned fixture evidence automatically selected; selection toggled while a field remained focused.
- Provider summary and eight-digit input reached the parent callback.
- Fixture code displayed with expiry and disappeared after its 15-second fixture expiry. Production policy remains 15 minutes.
- Provider-completed fixture state removed entry controls, cleared the entered code and displayed recorded proof.
- Simulated storage failure left no saved evidence and displayed an error.
- An 11 MiB synthetic file was rejected by the native 10 MiB client limit.

These checks do not validate private object storage, server code validation, real transport evidence, authenticated booking completion, routing, payments or payouts. Those require the existing independent backend/network acceptance gates.

## Regression checks and reproduction

32 native tests passed: eight new rendered completion-readability cases, five customer lifecycle cases and the existing native-service/partner parity cases. Native TypeScript and fixture syntax checks passed.

The new readability regression renders the component for both roles, both palettes and empty/populated evidence. It deliberately gives the host the opposite background and checks actual rendered text/placeholder contrast (at least 4.5:1), input outlines (at least 3:1), readable disabled labels, minimum font size and 48 dp touch targets. It is part of the existing Mobile Listing CI workflow; this is not a complete accessibility certification.

From `carmazium app/carmazium app`:

```sh
node --test scripts/test-completion-readability.test.mjs scripts/test-customer-service-lifecycle.test.mjs scripts/test-native-service-completion.test.mjs scripts/test-partner-service-parity.test.mjs
npx tsc --noEmit
node scripts/completion-emulator-fixture.mjs --phone
# Alternatively add --dark for the dark palette.
# Forward loopback Metro with the authorised emulator's adb:
adb reverse tcp:8089 tcp:8089
adb shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8089 -p host.exp.exponent
```

The script prints its disposable workspace and SHA-256 of the copied component. Open Expo Go's home once before the URL if a cold start remains on its loading screen. Stop the owned Metro process and remove its adb reverse mapping after testing. Never import the fixture into the application or use its synthetic responses as backend acceptance.

## Release boundary

Implemented and tested in development only. No production deployment, migration, live marketplace-payment activation or store release. Shared business identity, core KYC, overall rating and immutable prices are unchanged.

Weighted acceptance remains **47.95% credited / 52.05% remaining**. The compound completion/native criteria remain open: authenticated private-storage journeys, physical devices, complete cross-market handoff and release gates are still outstanding. The programme is not commercially operational.


## Saved evidence

[Machine-readable scope and screenshot hashes](evidence/android-emulator-verification.json). [Released dealer dashboard](evidence/android-release142-dealer.png), [released provider dashboard](evidence/android-release142-provider.png), [current-source Personal view](evidence/android-source-personal-dashboard.png).

Completion at 390 dp and 130% text: [light top](evidence/completion-android-light-phone-top.png), [light lower controls](evidence/completion-android-light-phone-bottom.png), [dark top](evidence/completion-android-dark-phone-top.png), [dark lower controls](evidence/completion-android-dark-phone-bottom.png).

The light captures show the corrected component but precede the fixture status-bar background correction. Dark status-bar contrast was visually verified after correction. The final light status-bar recheck was interrupted when the emulator switched to Chrome; that capture is excluded. Screen control was paused to avoid interfering with another session. This remaining fixture-only recheck is not represented as passed.

## Native address display follow-up

Provider pickup, delivery and inspection addresses and the customer inspection address now omit an already-present matching postcode, including case/spacing variants. Missing fields no longer add a trailing comma. This is display formatting only; saved addresses, routing inputs and immutable quotation/payment amounts are unchanged. Seven offline formatter examples and all five native customer lifecycle checks passed; native TypeScript passed. This follow-up has not been rechecked visually in the emulator because screen control was paused after external interference.

## Completed light-mode recheck

Resumed on 3 December at source dfa4a663 after the director instructed continuation. The final light status bar, provider panel and customer disabled state were visually inspected on the Android emulator at 390 dp constrained width and 130% text. All were readable; Generate completion code remained disabled without evidence and its explanation was visible. [Provider and status bar](evidence/completion-android-light-statusbar-final.png); [customer disabled state](evidence/completion-android-light-customer-final.png). This completes the previously interrupted fixture-only check. The original 100% Android font scale was restored; the owned Metro process and adb reverse connection were stopped/removed. No real storage, payment or physical-device acceptance is implied.

## Authenticated policy-1 continuation — 3 December

Later verification now covers four actual authenticated browser policy-1 Checkout/private-evidence/code/customer-confirmation/settlement journeys, plus a fifth mixed browser/Android journey with real native provider uploads/completion and native customer confirmation. These supersede the earlier narrower pending statements above only within their documented scope. Ten owned private objects were removed and exact absence verified. [Current evidence, synthetic setup, test counts and remaining native/staff/physical/commercial limits](POLICY1_AUTHENTICATED_JOURNEYS.md). No production release or additional compound-gate credit.
