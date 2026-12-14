# Android photo counter correction — 14 December 2026

## Scope and reported failure

Owner screenshots show Android's full-screen auction counter changing from 9 / 24 to a clipped 10 /, with Close, 100% and the bottom instruction also clipped. The formatter retains the full total; the Android viewer relied on intrinsic system-text measurements and fixed toolbar heights.

Auction and retail details/cards share ImageLightbox.android.tsx. iOS auction/cards use ImageLightbox.tsx; iOS retail detail uses its separate inline modal. The iOS implementations were reviewed and the base viewer's behavioral tests passed; no iPhone device test or matching iOS defect is claimed.

## Correction

- Give the entire current / total label the available flexible header width and keep it on one line.
- Use loaded Inter fonts for Android controls, reserve text-scaled Close and zoom widths, and keep percentage text inside its allocated control.
- Allow toolbar heights to grow and the hint to wrap between the arrows.
- Measure the remaining photo viewport after layout, including all safe-area edges, and use that size for zoom/pan.
- Preserve existing gestures, navigation, zoom limits and the visible zoom-control backdrop.

Implementation commit: e024e8025b920683d41889cd57a9127c307c59ac.

## Native visual evidence

Tests ran on the owner's authorised Windows laptop in the Android emulator, with Expo Go SDK 54 / React Native 0.81.5 loading the actual corrected source. A local fixture used 24 positions with an existing app photo asset. This was component rendering, not a live auction or purchase and not a signed candidate installer.

| Scenario | Observed |
| --- | --- |
| 360dp portrait, 130% text | Full 9 / 24, 10 / 24 and 11 / 24; full Close, 100%, 150% and instruction |
| Last photo and previous | 24 / 24, disabled Next; Previous returns to 23 / 24 |
| 320dp portrait, 200% text | Full 10 / 24, Close and 100%; instruction wraps; both navigation arrows remain visible |
| Landscape, 200% text | Selected photo 10 retained; complete counter and controls stay in bounds |
| Original viewer at 320dp / 200% | Hint ran off-screen and Next disappeared from the visible/accessibility tree |

The exact Samsung counter clipping was supplied by the owner and did not reproduce identically on the emulator's default font. The native checks establish that the corrected layout retains the entire string at the reported digit boundary and under larger text; they do not replace physical Samsung/iPhone acceptance.

![360dp portrait at 130% text](photo-counter-2026-12-14/photo10-font130.png)
![320dp portrait at 200% text](photo-counter-2026-12-14/photo10-font200.png)
![Landscape at 200% text](photo-counter-2026-12-14/photo10-font200-landscape.png)

## Automated verification

- Full native TypeScript: passed.
- Android listing improvements, auction fullscreen gallery and marketplace card gallery: 12 tests passed.
- The added behavioral case walks photo 9 through 24, returns to 23, and checks that a measured viewport change retains selection while resetting zoom bounds.
- git diff --check: passed.
- Independent source review found no further correction required.

## Delivery

These changes require new Android APK and Google Play AAB builds. Google Play binaries disable Expo OTA. Source/PR readiness does not by itself mean customers have received the update. Candidate, publication and Play submission outcomes must be recorded separately with exact version, source and artifact hashes.
