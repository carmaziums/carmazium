# Authenticated native capability documents — 4 December 2026

## Verified outcome

Three actual Android picker/multipart uploads passed against real bearer-authenticated Nest capability controllers and the existing private Supabase bucket. The existing provider signed in successfully; the existing administrator signed in separately in Chrome and approved all three documents through the real review screen. Native provider screens subsequently displayed approved/current evidence for delivery Motor Trade, delivery Public Liability and inspection Public Liability.

Signed browser downloads returned HTTP 200 and exact fixture bytes: PDF 675 bytes, SHA-256 `09487d772f17c87b3e4b0b2f770a8eb372a163f4d5dde00c6cb08896e9201d63`; PNG 75 bytes, SHA-256 `59c2170bcd3fd35b6493598c0db328e289c3234e8da4635f38a834800e3653e3`. These are the previously validated synthetic document fixtures, not genuine insurance certificates.

An actual unrelated-account native sign-in returned the ownership error without document content. Separate authenticated provider-read, admin-read and upload probes returned 403; an anonymous read returned 401. All three reviews were attributed to the actual administrator. Both capabilities remained PENDING with verification READY: final approval was disabled because Stripe Connect was incomplete. One shared provider extension and the original core KYC were preserved.

Machine evidence: [HTTP, storage, SQL and cleanup](evidence/capability-documents-native.json), [UI observations](evidence/capability-documents-native-ui.json).

## Readability corrections verified on Android

The first light run exposed inputs below 48 dp. The enlarged dark run exposed a clipped date-format hint and faded disabled upload text. The existing component now has:

- Inputs at least 48 dp high.
- Persistent, wrapping optional/required date labels and a short YYYY-MM-DD placeholder.
- A readable outline for disabled upload, with an explanation of the missing file/expiry prerequisites.
- Existing customer-selected themes and original application identity preserved.

Final light inputs measured 72 physical pixels at density 1.5 (48 dp). Dark at font scale 1.3 measured 77 pixels (51.33 dp); fully visible buttons measured at least 78 pixels (52 dp). Final screenshots were visually inspected for readable text, wrapped labels and accessible controls. This is not a claim that every app screen or every possible customer-selected colour was audited.

| Evidence | Scope |
| --- | --- |
| [Light picker selection](evidence/capability-native-light-picker-selected.png) | Real Android PDF selection before readability refinements |
| [Light inspection upload](evidence/capability-native-light-inspection-pending.png) | Pending upload and three owned picker-cache copies removed |
| [Light delivery approval](evidence/capability-native-light-delivery-approved.png) | Both delivery certificates approved/current |
| [Dark inspection approval, 130%](evidence/capability-native-dark-inspection-approved-130.png) | Inspection approved/current |
| [Dark unrelated account, 130%](evidence/capability-native-dark-outsider-denied-130.png) | Ownership denial, no document disclosure |
| [Final light form](evidence/capability-native-light-form-final.png) | Corrected source, 48 dp inputs, readable disabled explanation |
| [Final dark form, 130%](evidence/capability-native-dark-form-130-final.png) | Corrected source, persistent date labels and readable disabled action |

The earlier dark form screenshot is retained as defect evidence, not the final accepted form. Light, intermediate dark and final light/dark source manifests identify the exact copied dependencies. Actual source components and serviceOperationsApi were copied; only the login/HTTP adapter and surrounding fixture screen were isolated. The final UI-only refinements did not repeat the three uploads.

## Validation and cleanup

- Native TypeScript passed after the final source corrections.
- Two generated fixture syntax/provenance cases and seven existing document interaction cases passed.
- Four existing admin evidence revision/conflict cases passed.
- Six existing isolated-host rejection guards passed.
- Counts are overlapping subsets of subsequent CI; do not add them to larger totals.

The successful host run completed at 12:51 UK. Its three owned private objects were deleted and absence verified, disposable QA transaction rolled back, and all eight temporary login sessions signed out locally. Three owned picker-cache copies were removed after successful uploads. The two owned emulator Downloads files and owned UI XML were removed; original unrelated downloads were preserved. Both owned adb reverse mappings and Metro were stopped; font scale returned to 1.0. Original `uk.carmazium.app` installation was verified unchanged. Both owned browser tabs were closed; five temporary asset/workspace directories and eleven helpers/state files were removed.

## Precise limits and credit

This is a real authenticated native component → HTTP/private storage → browser administrator → native approval journey, running in Expo Go on BlueStacks. The business, KYC, declarations and application rows are synthetic local fixtures. It does not establish normal full-app navigation, production capability activation, payout readiness, actual insurance validity, staff job completion, physical-device acceptance or commercial readiness.

No production account, role, profile, schema, storage policy or configuration changed. No Stripe traffic, money movement, migration, deployment or store release occurred.

The document-upload/review subtask is now verified in browser and native. The compound activation gate remains open: #1051 stays 6/7; #1052 stays 4/7; #1053 remains uncredited. **53.79% verified weighted acceptance / 46.21% remaining.**
