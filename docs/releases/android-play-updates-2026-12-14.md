# Android updates through Google Play — 14 December 2026

## Scope and release state

The owner requested that Android's automatic update notice always take customers to Google Play, including installations originally downloaded from the website. This change accompanies the auction/retail photo-counter correction merged in PR #1079 (7ac0186b3fb89186003d88e54ccb2c4f615ffb79).

This document records reviewed source, tests, and layout evidence. At this checkpoint the new native helper has not yet been compiled into a signed release or submitted to Google Play. Candidate verification and publication must be recorded separately; source merge is not customer delivery.

## Resulting behavior

- All customer Android builds share one updater. It checks the independent `androidPlay` response from `/api/app-version`; website APK versions cannot announce a Play update.
- Checks run on launch, foreground resume and periodically while the app is open. Failure retry and optional reminders remain. Later snoozes for 24 hours; opening Play snoozes the same notice for one hour without claiming installation completed.
- The update prompt and Settings open only the original CarMazium listing through an Android intent explicitly targeting `com.android.vending`. If Play cannot open, the only fallback is `https://play.google.com/store/apps/details?id=uk.carmazium.app`.
- A small Android Expo module exposes the actual installed package and version from PackageManager. The updater does not trust potentially stale Expo manifest version data.
- Android no longer downloads APKs or invokes a package installer. Native Expo OTA is disabled, its request channel is removed, and `REQUEST_INSTALL_PACKAGES` is removed and blocked in generated and merged manifests.
- The Android-only manifest plugin also covers local/EAS builds. Both candidate workflows verify the generated and final binary policies. Shared/iOS update configuration is preserved.
- Prompt content scrolls within safe margins; Settings actions are stacked and allow text to wrap.

## Release availability and migration

Google Play Console was independently checked on 14 December 2026. Production release **145 (1.0.2) - Dealer counter-offer fix** was active at full rollout. The checked-in published Play signal therefore remains **145**. Advance it only after a later release is actually available in full production, not after a build, upload, internal test, review submission, partial rollout, or website APK publication.

The existing legacy `android` APK response is preserved truthfully for old installed binaries. Adding `androidPlay` cannot rewrite old installed updater code. Those users need a first native upgrade containing this change before future in-app update actions use Play. Do not advertise a new website APK ahead of Play availability and claim that old clients already use the new route.

The actual **Play app-signing certificate**, downloaded from the App signing key section (not inferred from the upload key), has SHA-256:

`EA:9B:8D:67:33:EE:68:D6:E3:6C:E0:92:E8:1C:0E:36:03:30:A5:6D:DE:9E:D0:B4:ED:B2:C4:21:C8:60:0F:24`

This matches the retained website APK signer. Play also applies account/library and device eligibility; opening its listing is not proof that an update was installed.

The earlier photo-only build-146 candidates from source `7ac0186b3fb89186003d88e54ccb2c4f615ffb79` (APK run 49264522178, Play run 49264526972) are **superseded and must not be published** under the new requirement. The old website candidate still enables Expo OTA. Any final release must be built from this new reviewed source and bound to its new run IDs and hashes.

## Verification receipts

- Native updater, prompt and Settings tests: **26 passed**.
- Native TypeScript check: **passed**.
- Server Play-release signal plus existing website-download tests: **16 passed**.
- Release/distribution guards plus Android policy tests: **20 passed**.
- SDK 54 local-module autolinking resolves `expo.modules.carmaziumplaystore.CarMaziumPlayStoreModule`; all five native module source/config files survive Git and EAS archive filters.
- Actual Expo introspection produces Android Updates `ENABLED=false`, launch check `NEVER`, wait `0`, and no request headers, while generated iOS Expo.plist retains its previous enabled state, runtime and URL.
- Final APK manifest verifier was exercised against retained real binaries: Play build 145 passed; the old website build 145 correctly failed because of its installer permission.
- Independent review confirmed native identity handling, canonical Play destination, no remaining runtime Android downloader/OTA route, and corrected large-text layouts.

### Native layout evidence

The actual production components and styles were rendered in an isolated Expo fixture. Only release-check and storage boundaries were simulated (available release 146, installed identity 145). These are layout checks, not proof of a signed release or an actual store installation. No customer data or transaction was used.

At **320dp x 640dp, 200% text**, Settings labels wrapped within their buttons. The update notice scrolled to both complete actions. After resizing to **640dp x 320dp, 200% text**, Update in Google Play and Later remained reachable; Later was successfully tapped. Emulator dimensions and text scale were restored afterward.

![Settings at 200 percent text](play-updates-2026-12-14/settings-font200.png)

![Update actions at 200 percent text](play-updates-2026-12-14/notice-actions-font200.png)

![Update actions in landscape at 200 percent text](play-updates-2026-12-14/notice-landscape-font200.png)

## Required final release evidence

1. Compile this exact source into new signed APK/AAB candidates; confirm the local module is present.
2. Independently verify package, version, source, signer, hashes and compiled Android update/permission policy.
3. Install the reviewed signed binary over the retained customer app; verify the real displayed native build and the actual Google Play target, plus auction and retail photo viewers.
4. Submit the verified AAB to the correct production track. Preserve unrelated drafts and Apple submissions.
5. Keep the published Play signal at 145 until full availability is verified, then advance it and verify the live endpoint. Website publication must use the matching verified artifact after Play availability.

## Primary references

- https://developer.android.com/distribute/marketing-tools/linking-to-google-play
- https://developer.android.com/google/play/app-updates
- https://support.google.com/googleplay/android-developer/answer/9842756
