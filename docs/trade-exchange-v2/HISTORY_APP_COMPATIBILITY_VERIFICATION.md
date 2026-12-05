# Historical jobs and installed-app compatibility — 5 December 2026

Source head `4bc515473`, following privacy implementation `ca359f6fc`, in existing draft PR #1061.

## Acceptance scope

The #1054 “preserve history and app compatibility” component is accepted for backward-compatible retention of the existing service contract and installed application. It does not close the separate complete new web/native journey, signed physical-device/push, commercial/payment or marketplace cutover criteria.

## Historical HTTP contract

The existing real Nest HTTP/PostgreSQL suite now exercises an older client that supplies no workspace header. Real application session authentication, guards, workspace middleware, response wrapping, controller and service code run against rolled-back synthetic records.

Seven retained job states are covered: PAID, IN_PROGRESS, COMPLETED, RELEASED, DISPUTED, CANCELLED and EXPIRED. Each has its original customer/provider IDs, vehicle, accepted quote/agreed price and payment record.

- The customer’s unscoped list and detail remain available.
- The provider’s unscoped assigned list and detail remain available during routine verification renewal.
- Explicit Personal scope returns the same customer response as the unscoped old client.
- Old jobs remain `directBooking:false` and `requiresCompletionProof:false`; they are not silently converted to new policy or marketplace bookings.
- Anonymous requests are denied. Administrative suspension still denies provider access; it is deliberately different from routine verification renewal.
- Whole job/vehicle/quote/payment objects are identical before and after reads. All fixture changes roll back.
- Current immutable quotation and action history remains protected; the companion privacy tests prove staff grants do not reclassify old Personal/legacy purchases.

The first compatibility fixture incorrectly modeled routine renewal as administrative suspension. The existing code correctly denied it. The fixture now uses the actual PENDING/REVERIFICATION_REQUIRED state, and separately verifies suspension denial. No authorization policy was relaxed.

## Existing installed Android application

The director’s BlueStacks Android 9 emulator on DESKTOP-LPIB4R3 still has `uk.carmazium.app`, version 1.0.2, versionCode 145. First-install date remains 21 November; last package update remains 3 December. No package was replaced, account recreated or data cleared.

Using the already signed-in authorized test account, the existing installed app opened:
- Service Provider Dashboard, showing two approved services;
- My Work, with the actual empty assigned-history state and its retained-work explanation;
- Dealer dashboard;
- Personal view and My Dashboard, with the existing account state retained.

[Installed provider dashboard](evidence/installed-android-provider-compatibility-2026-12-05.png).

This is a read-only smoke check of the installed application against its existing backend. It is not an installed APK run against the draft backend. Compatibility with the changed backend is independently exercised through the real HTTP contract above and existing web/native regression suites. Empty live test-account history is not substituted for the seven-state synthetic history check. Font scale remained 1.0; application identity and session were preserved.

## Exact-head verification

At `4bc515473`:
- [Backend/PostgreSQL/runtime workflow](https://github.com/carmaziums/carmazium/actions/runs/47459999631): 3,065 backend tests passed; 373 separately gated cases skipped. Disposable PostgreSQL: 331 passed plus 18 customer-chat cases = **349 passed**; 12 external cases skipped.
- Full synthetic database restore succeeded; row/checksum and RLS matched for all 13 tracked marketplace, permission and action-history tables.
- [Native checks](https://github.com/carmaziums/carmazium/actions/runs/47459999547), [release contracts](https://github.com/carmaziums/carmazium/actions/runs/47459999569), [mobile chat](https://github.com/carmaziums/carmazium/actions/runs/47459999519), authentication, navigation and provider guards passed.
- Backend TypeScript and 113 focused unit cases also passed locally. Counts overlap and are not added to CI totals.
- The paid model evaluation and production deployment were skipped.

The [privacy report](STAFF_PURCHASE_PRIVACY_VERIFICATION.md) records the new purchase-scope boundary. The [store-status check](STORE_STATUS_CHECK_2026-12-05.md) records official public availability and unresolved authenticated release status.

No main merge, production migration/deployment, store release or live booking/payment activation. Staff execution remains default off. Full authenticated staff purchase/checkout/completion/chat continuity and automatic new-room subscription remain open.
