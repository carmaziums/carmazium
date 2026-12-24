# Store status check — 5 December 2026

Read-only snapshot using the director's existing laptop Chrome, approximately 01:08–01:18 UK. No release, rollout, submission, app identity or production setting was changed.

| Channel | Current observed status | Release consequence |
|---|---|---|
| Google Play, `uk.carmazium.app` | Public UK listing available, publisher CarMazium Limited, updated 3 December 2026, counter-offer release notes. Refreshed publishing overview says last published 3 December 2026 and shows no pending-review section. | Existing release remains available. This does not approve the Trade Exchange branch for release. |
| Direct Android APK | The production download page links `CarMazium-1.0.2-v145.apk`. The existing emulator package is 1.0.2, versionCode 145. | No APK replaced or installed in this check. |
| Microsoft Store, `9NM4J1WF051B` | Official UK listing available as CarMazium, publisher CarMazium Ltd, with Download and View in Store actions. | Existing listing remains available. Pending developer submissions/build state were not established because Partner Center requires sign-in. |
| Apple App Store, `6837996479` | The official UK public page returns “The page you're looking for can't be found.” The website offers Home Screen installation, not an App Store download. App Store Connect requires sign-in. | Public UK native availability is not verified. Current review outcome/build/distribution cannot be inferred from the public page. Do not replace the earlier review record with an assumed approval or rejection; authenticated confirmation is still required before iOS release work. |

## 6 December authenticated follow-up

Microsoft Partner Center lists CarMazium in two markets. The [product overview](https://partner.microsoft.com/en-us/dashboard/products/9NM4J1WF051B/overview) identifies Submission 1, last modified 26 November 2026, as the current Store presence. It offers Start update. No update was started. This confirms the existing product only. App Store Connect redirected the app distribution page to sign-in. Apple review status remains unverified.

## Evidence

- [Google public listing](https://play.google.com/store/apps/details?id=uk.carmazium.app&hl=en_GB&gl=GB)
- [Google refreshed publishing overview screenshot](evidence/store-google-publishing-2026-12-05.png)
- [Microsoft public listing](https://apps.microsoft.com/detail/9NM4J1WF051B)
- [Microsoft listing screenshot](evidence/store-microsoft-public-2026-12-05.png)
- [Apple UK public page](https://apps.apple.com/gb/app/carmazium/id6837996479)
- [Apple unavailable-page screenshot](evidence/store-apple-public-2026-12-05.png)
- [Production installation options](https://www.carmazium.com/download-app)

An initially retained Google tab displayed an older in-review state. It was refreshed before this assessment; only the refreshed result is current evidence. Microsoft's listing content was read from its rendered shadow DOM and visually checked; hidden installer-dialog text was not treated as evidence of a download. No installer was requested.

## Acceptance boundary

This completes the read-only **store status check** item in #1054: current official public availability is recorded for all three stores, the accessible Google developer state is refreshed, and unavailable administrative status is explicitly blocked from release decisions. This is not a claim that Apple review or a new marketplace release passed. Repeat this time-sensitive check before any eventual release; resolve authenticated Apple/Microsoft submission state then.

The complete new application journey, physical-device/push checks, marketplace cutover, payment/commercial approval and production/store release remain separate open criteria. Existing staff purchases and production marketplace payments remain disabled.


## Authenticated continuation on 5 December

The director signed into Apple Developer and Microsoft on the existing laptop. A fresh App Store Connect tab reached Apps, and its rendered content explicitly listed CarMazium: iOS 1.0.2 **Waiting for Review**, macOS 1.0 **Prepare for Submission**. This replaces the earlier access blocker; it does not establish iOS approval or distribution. The director's Developer Account screenshot also shows an expired payment-card notice, which does not by itself establish membership expiry.

Microsoft Partner Center was opened through its visible Partner Center link. Apps and games listed one product: **CarMazium**, type **MSIX or PWA app**, **In the Microsoft Store**, two markets. The authenticated account therefore has access to the correct app. Package version and pending submission detail were not yet inspected in this continuation.

These were read-only checks. No submission, rollout, package, country selection, membership payment or app identity changed.

## Authenticated package and territory detail

The live Microsoft overview shows Submission 1, last modified 26 November 2026, with the product in Store. Its read-only product-detail page lists CarMazium.msixbundle v1.0.2.0 (Neutral, Windows.Desktop minimum 10.0.19041.0) as first choice, and CarMazium.classic.appxbundle v1.0.0.0 (Neutral, minimum 10.0.16299.0) as fallback. A restricted runFullTrust capability warning remains displayed in the package page; it does not negate the overview's observed live state. No Start update, package removal, upload or availability mutation occurred.

Apple's authenticated version page confirms iOS1.0.2 **build14 Waiting for Review**. The availability summary lists **174 countries or regions Available on App Release**, with **China mainland Not Available**. The generic China-compliance notices on the version page were not treated as proof that China was selected. The explicit availability list confirms the requested exclusion is preserved. Availability on release is not present approval or public distribution.
