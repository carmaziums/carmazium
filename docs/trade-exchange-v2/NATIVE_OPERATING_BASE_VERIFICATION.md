# Native operating-base owner panel verification

Date: 5 December 2026 (UK)

The existing **Business & Payments** section now contains one private operating-base panel for the selected business owner. Delivery, collection, recovery and inspection use the same shared business authority. This adds no dashboard, account, KYC process or native administrator workflow.

## Behaviour

- Reads the current owner profile and requires the explicitly selected matching `dealer:<businessId>` workspace before loading private evidence. Staff and Personal contexts cannot use the controls.
- Reuses the saved business/trading address and existing private proof of address. Missing proof points to the existing business verification screen.
- Device location is requested only after the owner explicitly confirms being at the selected premises. Coordinates have no editable fields and are never written to client storage.
- Accepts a fresh UK reading with reported accuracy from 1 to 100 metres; rejects stale, future, out-of-area, missing-accuracy and explicitly mocked readings. Location capture is bounded to 15 seconds.
- Address changes, account/workspace changes, focus loss, backgrounding and source changes invalidate captures and consents. Late responses are discarded.
- Submission rechecks the current owner and private record before dispatch, then uses the server revision. A duplicate tap cannot dispatch a second write. An uncertain response requires reloading the current record before another submission.
- Consent switches use expanded touch targets in centred rows at least 48dp high. Disabled actions retain opaque neutral backgrounds and readable text while remaining disabled.
- Current status, review notes and previous withdrawal reasons remain readable. Approval is described as one radius-coverage requirement, with service publication and other eligibility still applying.

## Automated evidence

`node --test scripts/test-native-operating-base.test.mjs scripts/test-provider-settings-sections.test.mjs`

Result: **38 passed, 0 failed** (29 new native-panel/API boundary cases and 9 existing inline settings regressions).

Checks include owner/workspace binding, Personal and staff rejection, fresh pre-write ownership/source checks, private record mismatch, permission denial, inaccurate/missing/outside/stale/future/mocked coordinates, explicit capture/consent, address reset, repeated submissions, ambiguous responses, late GPS/API callbacks, background invalidation, proof reuse, withdrawal history, expired captures, endpoint encoding and malformed-record rejection.

Full native TypeScript check: exit 0. Offline fixture JavaScript syntax and dark 320dp prepare-only checks: exit 0. Scoped whitespace check: clean.

## Final Android fixture evidence

`scripts/operating-base-emulator-fixture.mjs` copies the actual native panel and controls with source hashes. Owner, API, location and records are explicitly synthetic; no backend, private proof, real location permission, approval, payment or production operation is used. Final captures include the expanded switch hit areas and disabled-action contrast refinement.

| Fixture | Evidence | Observation |
| --- | --- | --- |
| Light, 400dp column, native font scale 1.0 | [Top](evidence/native-operating-base-final-light-400-top.png), [controls](evidence/native-operating-base-final-light-400-controls.png), [manifest](evidence/native-operating-base-final-light-fixture.json) | Visually reviewed. Address, status, history and consent/action copy wrap without clipping. Disabled actions remain readable. Scrolling reaches the final controls. |
| Dark, 320dp column, native font scale 1.3 | [Top](evidence/native-operating-base-final-dark-320-130-top.png), [middle](evidence/native-operating-base-final-dark-320-130-middle.png), [controls](evidence/native-operating-base-final-dark-320-130-controls.png), [manifest](evidence/native-operating-base-final-dark-fixture.json) | Top, middle and final controls visually reviewed. Heading, status, review/history/address and consent text wrap cleanly; capture/submit/reload labels remain readable without clipping. Root retrieved and inspected the committed top and controls images through GitHub after laptop image retrieval stalled. The pale fixture diagnostic banner is outside the product panel and is not product contrast evidence. |

The native component was constrained to centred 400dp/320dp columns within the emulator. This is a narrow-layout fixture check, not a physical-device full-viewport test. The visible diagnostic records the native font scale; the manifests identify the copied source hashes and capture wrapper. Viewport-edge truncation in scrolled captures represents normal scrolling.

To reproduce from the native directory, use `node scripts/operating-base-emulator-fixture.mjs --width=400 --port=8098` for light, or `node scripts/operating-base-emulator-fixture.mjs --dark --width=320 --port=8099` for dark. Set Android font scale to 1.3 for the latter and verify the visible banner before capture. `--prepare-only` creates the offline workspace without starting Metro. Use a separate Expo Go experience and restore the previous font scale and owned forwarding afterward. Temporary workspaces contain a dependency junction; unlink that junction before removing the workspace.

The temporary fixture Metro was stopped, fixture forwarding removed, Android font scale restored to 1.0 and the temporary density override reset. Expo Go was returned to the existing 8096 experience without signing out, clearing app data or changing the original installed app. A fresh post-restore bounds observation belongs to the separate normal-app check.

## Remaining limits

Normal-app API verification and full native acceptance remain pending. These checks do not prove a real operating-base location, approve business evidence, establish physical-device behaviour or close the full native acceptance criterion. No production flags, application identities, permissions configuration, deployment or store release were changed.
