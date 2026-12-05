# Normal-app phone layout, recovery draft and greeting verification

Date: 5 December 2026, Europe/London.

The normal Expo Go application completed an owner recovery-draft save and server reload at a real 320dp width with 130% text. The greeting close button was corrected and verified through an app restart. Recovery publication and the fourth booking remain pending. This is not signed-binary, payment, private-proof, or production-eligibility acceptance.

## Runtime and preservation

The coordinated API/Metro refresh at 05:49–05:51 used a separate git archive of `97a21dfa4edf489de1e2b40c0437156ab5a84dfe`. Both dependency locks matched the installed dependencies. Independently formatted source/generated Prisma schemas were identical; the backend compiled 660 files, TypeScript exited 0, and all 47 isolated-host safeguards/assembly tests passed. No shared working-tree reset or database schema operation occurred. Exact source/dist/lock digests are in `evidence/native-normal-app-refresh-provenance-20261205.json`.

The saved customer/staff sign-in recovered after restarting Expo Go without clearing application data; Personal remained selected. Subsequent owner sign-in used the ordinary visible form and the already authorised account. The original installed CarMazium application was untouched.

The normal host retained four local fixture users, three bookings and three holds. Owner permission revision 3 remained BOOK=false/PAY=false. Payment rows remained zero. The original database retained 5,443 users and 1,805 service jobs. Identities use real Supabase verification; roles, business eligibility, prices and routing in this isolated database are synthetic.

## Measured displays

The earlier full-app journeys used a 900×1600 portrait screenshot at 240dpi, approximately 600dp wide. They are functional evidence, not narrow-phone layout acceptance; their committed records remain unchanged.

| Check | Actual Android window | Density | Text |
| --- | --- | --- | --- |
| Original baseline | 900×1600 portrait; physical size 1600×900, no override | 240dpi | 100% |
| Light recovery form | 585×1040 portrait, from size 1040×585 | 240dpi; 390dp width | 100% |
| Owner editor and greeting | 480×960 portrait, from size 960×480 | 240dpi; activity reports sw320dp/w320dp/h616dp | 130% |

A density 369 override was reported by `wm` but did not change the actual activity/window configuration. That attempt receives no narrow-phone credit. Size overrides did change the foreground window and were used for the measured checks.

Dark appearance was selected through the normal confirmation. In this Expo Go run the palette took effect after a process restart. At 06:26 the original size, density and font settings were restored: physical 1600×900, density 240, no overrides, font_scale1.0. Light appearance was selected through the normal confirmation and Expo Go reopened. Only the existing 3110/8096 reverse mappings remained.

## Recovery search and quote boundary

The Personal customer opened the normal navigation menu → TradeXchange → Vehicle Transport, selected Vehicle recovery, entered B1 1AA → B2 4QA, car and Non-running, and tapped **Find providers**. This was not a comparison request.

Both fixture providers were returned. The selected provider retained Non-running, but calculating with full synthetic addresses and preferred date 10 December correctly refused: “This provider does not support the selected vehicle condition.” No hold or fourth booking was created. A separate Running calculation returned an explicitly synthetic 50-mile address-specific price of £87.50; it was only a quotation.

The frozen native browse request included postcodes and vehicle type but omitted vehicleCondition; comparison included it. This directory-filter defect was reported separately. Its later correction is not part of this runtime. The quote refusal remains fail-closed evidence.

The two 390dp light screenshots show the condition controls and refusal. The greeting covered part of the date/address area, so these are not an unobstructed-form pass.

## Reviewed local overlays

The owner Service prices entry initially remained hidden because the local Metro launch lacked the separate provider-drafts preparation flag. At 06:08 the owned launcher added only `EXPO_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED=true`. It preserved the archived source, session and database.

The screen then reached the real API, which correctly refused draft configuration because the host's execution flag was off. After review, a new sibling `native-marketplace-owner-drafts-qa-host.cjs` was copied beside the original archived host and launched with `TRADE_NATIVE_NORMAL_APP_PROVIDER_DRAFTS=1`. The original archived host bytes, compiled domain files and locks were preserved for the separate checkout harness. Publication, payments and private-storage routes remained blocked.

Only the reviewed `GlobalAIChatBot.tsx` correction was also copied into the Metro snapshot. These runs therefore use 97a21dfa **plus two documented overlays**, not an unchanged 97a21dfa application. Before/after hashes and launcher flags are in `evidence/native-normal-app-owner-drafts-overlays-20261205.json`.

The sibling API became ready at 06:18:36; its 45-minute lease runs to approximately 07:03:36. This timing is a runtime note, not a continuing availability guarantee.

## Greeting close and persistence

At 06:16:41 the 320dp dark screenshot showed the greeting covering the configuration error and Reload saved prices. Fresh uiautomator bounds were inverted: bubble `[360,696][456,672]`, close `[392,696][434,602]`. The bubble was positioned outside its trigger-only parent; visible X taps during the earlier quote flow did not dismiss it. The greeting recurred on a 20-second interval.

The reviewed fix places the bubble within the measured parent and provides a 44dp close target. At 06:19:17 the real close bounds were `[368,548][434,614]`: 66×66 pixels at 240dpi, exactly 44×44dp. The accessible close control was tapped at 06:19:55, removing the greeting while retaining the assistant launcher.

The same owner session survived a process restart. The greeting remained absent through 06:20:46, and Service prices controls were visible and operable. This verifies dismissal persistence without suppressing the marketplace route or removing the assistant.

## Ordinary owner draft save and reload

With Work selected, the owner opened Provider Dashboard → Service prices → Transportation settings → Vehicle recovery, selected Non-running alongside Running and driveable, and tapped Save draft prices. The normal UI reported “Draft prices saved. Your services have not been published.”

The saved recovery revision 2 was created at 06:23:36. A read-only audit confirmed `transportVehicleConditions={version:1,supported:['RUNNING','NON_RUNNING']}`. The pricing diff changed only generated version metadata; amounts and rules were unchanged. Only revision 1 remained published. All three prior bookings/holds and zero payments were retained.

At 06:25 the owner tapped Reload saved prices, reselected Vehicle recovery, and the fresh UI showed Running and Non-running checked and Damaged unchecked. The320dp dark/130% save and reload screenshots were opened and inspected. Selected conditions, save feedback and reachable controls remained readable while scrolling.

The frozen native editor has no publication action. The existing normal web owner path is `/dashboard/partner#service-settings`, with readiness and canonical publication APIs, but no web publication was performed here. Native publication, recovery booking/confirmation, and further complete narrow-phone journeys await the next coordinated runtime.

## Evidence

All files below are under `evidence/`. Screenshots were opened and inspected; they contain no credentials, tokens or account identifiers. JSON uses role aliases and equality facts.

- `native-normal-app-refresh-provenance-20261205.json`
- `native-normal-app-owner-drafts-overlays-20261205.json`
- `native-normal-app-recovery-condition-390-light-20261205.png`
- `native-normal-app-recovery-condition-denied-390-light-20261205.png`
- `native-normal-app-pricing-gate-320-light130-20261205.png`
- `native-normal-app-greeting-obstruction-320-dark130-20261205.png`
- `native-normal-app-greeting-obstruction-320-dark130-20261205.json`
- `native-normal-app-greeting-positive-bounds-320-dark130-20261205.json`
- `native-normal-app-greeting-dismissed-pricing-320-dark130-20261205.png`
- `native-normal-app-owner-recovery-before-20261205.json`
- `native-normal-app-owner-recovery-after-20261205.json`
- `native-normal-app-owner-draft-saved-320-dark130-20261205.png`
- `native-normal-app-owner-recovery-reloaded-320-dark130-20261205.png`
