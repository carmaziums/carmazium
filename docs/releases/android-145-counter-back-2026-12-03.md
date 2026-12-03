# Android 1.0.2 build 145 — dealer counter-offers

Source: `b74d1320e1f0780c3432d50b20f9c89009b0755c` (PR #1072).

The dealer Retail offers screen now offers Counter Back when it is the buyer's turn, alongside Accept Counter and Decline Counter. The form validates the amount and refreshes the latest offer before submission. It preserves the server's negotiation status and blocks duplicate submissions.

The director authorised release to the website APK and Google Play on 3 December 2026. Apple is explicitly deferred; this release does not submit an iOS build.

## Signed build evidence

- Package: `uk.carmazium.app`; version name `1.0.2`; version code `145`.
- APK build: https://github.com/carmaziums/carmazium/actions/runs/47189629092
- Play build: https://github.com/carmaziums/carmazium/actions/runs/47189669335
- APK publication: https://github.com/carmaziums/carmazium/actions/runs/47195051264
- APK SHA-256: `7e19f8578a7737beeb41106a25a6b018cdc3170e8b538b90fe19fbeaa7021f5e`.
- APK bytes: `120701537`.
- Play AAB SHA-256: `e51bb18ace7c4a023cd3ea726716068c4da3ba59aadecf513dc875552def03c1`.
- Retained signing certificate SHA-256: `ea9b8d6733ee68d6e36ce092e81c0e360330a56dde9ed0b4edb2c421c8600f24`.

Both successful CI runs are bound to the source above. Downloaded files were independently checked on the QA laptop against their CI evidence. The APK's actual manifest, signature, size and hash were verified; the AAB checksum, source/run binding and every signed payload entry were verified. The APK is non-debuggable, with the existing production Expo channel/runtime and check-on-launch NEVER.

## Validation

- Nine new dealer counter-response tests and 20 related native regression tests pass.
- Native TypeScript and Android Metro/Hermes export pass.
- PR #1072 required checks passed before merge.
- Exact signed website APK installed over the prior app on the Android emulator, retaining the signed-in dealer account; installed package reports build 145, min SDK 24 and target SDK 36.
- Reproduced the missing control on the old build, then confirmed Counter Back appears on the same pending seller counter after updating.
- Opened the counter form, checked amount input and submit button with the on-screen keyboard visible, and confirmed zero is rejected with an inline validation error.
- Closed the form and confirmed the existing offer and negotiation history remain unchanged. No valid counter, acceptance, decline, cancellation or other negotiation mutation was submitted during these checks.
- Confirmed the website already offers the Counter action for the same account/offer.

The approved-download manifest adds the already-public build 145 while retaining historical downloads. Production must advertise the matching version-145 URL and checksum together.
