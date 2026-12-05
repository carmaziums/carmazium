# Native review authentication return — 5 December 2026

A guest selecting “Sign in to review” from a Trade Exchange business now returns to the same service page and selected journey after authentication. The shared review form accepts an optional callback; existing vehicle-profile callers keep their SellerProfile return. The marketplace uses its existing ServicesScreen callback and openSignIn flow, adding no arbitrary navigation target. Both review and booking sign-in now carry the business service currently selected, rather than the category selected when the profile first opened.

The change is limited to ProfileReviewForm.tsx and NativeMarketplace.tsx. Existing authentication, email verification, onboarding and agreement gates remain unchanged. Returning to the signed-in review form never submits a review automatically; the existing save action and backend transaction eligibility still apply.

## Verification

- 12 new rendered cases pass in native `scripts/test-profile-review-return.test.mjs`. The harness renders the actual ServicesScreen, NativeMarketplace, ProfileReviewForm, openSignIn, LoginScreen and RootNavigator, with controlled authentication state, navigation, native primitives and read-only provider API responses.
- Cases cover all four categories; selected vehicle/journey retention; changed service for review and booking sign-in; the actual Login submit, Create an account and Continue browsing actions; verification/onboarding delaying restoration; one-time restoration; current and late/mismatched profiles; the legacy seller return; and zero automatic review POSTs.
- The new suite plus existing native marketplace journeys and reviews/body-guide regressions passed **57/57**, process 30292, exit 0.
- Native `tsc --noEmit --incremental false` passed, process 36152, exit 0. Owned diff whitespace check passed.

The sign-up case exercises the actual Login link and existing RootNavigator gates with simulated subsequent auth states; it does not create an account or submit the sign-up form. Native navigation primitives and identity verification are controlled adapters here. These results do not claim an installed-device authentication journey, external identity acceptance or a completed weighted cross-market criterion. No accounts, permissions, runtime hosts, live flags or backend review behavior changed. Root owns CI registration and the ensuing checkpoint.
