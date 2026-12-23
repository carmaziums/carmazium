# CarMazium iOS App Review response — UNSENT

**Status: internal draft. Not sent to Apple. Not a submission record.**

This document prepares the response to the review of CarMazium iOS 1.0.2 build 14. It separates facts established by the source audit from changes, build results, and physical-device evidence that remain pending. Do not copy internal notes or unresolved placeholders into App Store Connect.

## Submission and evidence state

| Item | Status |
| --- | --- |
| Rejected submission | iOS 1.0.2, build 14; review dated 17 December 2026, observed by the project owner’s assistant in App Store Connect |
| Review device | iPhone 17 Pro Max, as reported in the rejection |
| Source audit baseline | `carmaziums/carmazium`, commit `3e02dcac71e2e66c828e8cf67de7ed6cab655500` |
| Working branch | `fix/ios-app-review-20261218` |
| Relationship to rejected binary | The baseline is the current source candidate; it has not been proven to be the exact source embedded in build 14 |
| Replacement version/build | **PENDING — record the actual successful build, never reuse an assumed number** |
| Replacement commit | **PENDING — record after changes are complete** |
| Physical iPhone/OS used | **PENDING** |
| Apple/Google sign-in and sign-up physical QA | **PENDING** |
| Deletion recording required by reviewer | **PENDING — actual physical device, complete flow, replacement build** |
| Payment-model decision | **PENDING user response to the concrete options already presented** |
| Resolved iOS dependency / entitlement / binary check | **PENDING replacement build output** |
| External response or resubmission | **NOT SENT / NOT SUBMITTED by this work item** |

### Payment options already presented to the owner

1. Preserve digital products and prepare Apple IAP, with price/commission implications reviewed before activation.
2. Send a truthful, complete business-model explanation and ask Apple to clarify the treatment of the specific fees before a billing redesign.
3. Prepare a reduced iOS paid-feature scope, with the exact removals reviewed before release.

Do not silently select the reduced scope, change prices, claim an exemption, or describe StoreKit as implemented while this choice is unresolved. Known prices, user types, and source-supported payment behavior do not need to be reconfirmed with the owner.

## A. Proposed reviewer response

The following is a factual response draft for the currently audited implementation. If the replacement changes its billing behavior, update answers 2–4 to describe that replacement before sending. The auth/deletion sections deliberately do not claim a built or tested result.

### Guideline 2.1(b) — business-model questions

#### 1. Who are the users that will use the paid subscriptions in the app?

CarMazium does not currently offer paid subscriptions or recurring membership plans. Account creation and browsing are free. The app is used by individual vehicle sellers and buyers, sole traders, and dealerships. Verified dealerships may have staff accounts.

The current charges are one-off purchases: retail listing packages, optional vehicle-history reports and Featured Boosts, dealer identity-verification review, and a successful auction buyer fee. Customers may also pay for a separately quoted physical vehicle service or a vehicle warranty order. A fixed 28-day Featured Boost is a one-off purchase and does not renew automatically.

#### 2. Where can users purchase the subscriptions that can be accessed in the app?

There is no subscription-purchase flow. The one-off products are available through the CarMazium website and the relevant app screens:

- Native Stripe PaymentSheet is used for retail listing packages, seller report purchases in the listing flow, and auction buyer fees.
- Hosted Stripe Checkout is used for standalone Featured Boosts, the report checkout linked from vehicle details, dealer identity verification, physical service quotes, and vehicle warranty orders.
- A buyer’s emailed vehicle-report copy can be purchased on the website; the audited native app does not have a separate purchase call for that emailed-copy product.

CarMazium does not collect the vehicle purchase price. The buyer pays the seller directly for the vehicle. Retail buyers have no CarMazium retail buyer fee. The successful auction buyer fee is a separate platform charge associated with that physical vehicle transaction.

#### 3. What specific types of previously purchased subscriptions can users access in the app?

There is no subscription-access feature. The app and website use the same CarMazium account and backend, so the app recognizes previously completed one-off purchases and their saved state: paid listing packages, active Featured Boost periods, vehicle-history reports, auction buyer-fee completion, dealer-verification payments, service jobs, and warranty-order records.

Vehicle reports already attached to a listing, including legacy reports, can be viewed by signed-in users. Report PDF downloads are also available in the app. A report does not require each viewing user to purchase a separate copy. Historical verification payments and receipts remain recognized. Administrative listing-fee and auction-fee waivers are granted benefits, not purchased subscriptions.

#### 4. What paid content, subscriptions, or features are unlocked within your app that do not use in-app purchase?

In the currently audited implementation, Stripe payments provide these listing-related products:

| Product | Price | Included behavior |
| --- | --- | --- |
| Basic retail listing | £1 once | Classified marketplace publication, subject to review, with buyer offers/chat |
| Standard retail listing | £10 once | Basic benefits, a vehicle-history report, and Standard package badge |
| Premium retail listing | £25 once | Standard benefits, Premium presentation, and an initial 28-day Featured Boost |
| Standalone vehicle-history report | £9.99 | A staff-prepared report or uploaded report PDF attached to the vehicle listing, viewable/downloadable in the app |
| Standalone Featured Boost | £25 for 28 days | Enhanced search/Featured placement within CarMazium; no automatic renewal |

Separate Stripe payments cover the £125 successful auction buyer fee, the once-per-dealer £1 identity-verification review charge, agreed quotes for physical delivery/recovery/inspection services, and quoted vehicle warranty orders. The auction fee unlocks seller contact and deal details for the winning trader. Payment of the £1 verification fee does not itself approve the dealership; verification is separately reviewed. A warranty order does not create active cover until it is issued and its start date is confirmed.

We are not describing these one-off products as subscriptions or claiming that every car-related charge is exempt from in-app purchase requirements.

**Internal sending condition:** this answer accurately discloses the current Stripe digital products but does not remedy their payment-policy concerns. If IAP is implemented, replace this paragraph/table with the actual StoreKit products and identify only the remaining non-IAP services. If seeking clarification first, append the question in section B. If reducing scope, describe exactly what is absent from iOS and what historical access remains.

#### 5. Are the enterprise services sold to single users, consumers, or families?

CarMazium is a public vehicle marketplace for individual consumers, sole traders, and dealerships. Verified dealerships may add staff accounts. We do not currently sell an enterprise subscription, per-seat subscription, or family subscription. We are not claiming that the app is sold exclusively to organizations or groups for use by their employees or students. The charges are the one-off products and transaction/service fees described above.

### Guideline 2.1 — PassKit / Apple Pay

CarMazium includes Stripe’s React Native SDK for its supported payment flows. The pinned SDK version is `@stripe/stripe-react-native` 0.50.3. Its iOS pod specification includes `StripeApplePay`, whose framework dependencies include Apple’s PassKit framework.

The audited application does not configure a native Apple Pay checkout: none of its native PaymentSheet initialization calls supplies the Apple Pay parameters. PassKit is therefore present through the payment SDK rather than through a separate native Apple Pay feature that the reviewer needs to locate.

**Source change observed:** the unused Apple merchant identifier has now been removed from both the working Expo plugin configuration and `StripeProvider`. This is a source-level change, not evidence of a replacement binary. **Pending before final wording:** verify the replacement build’s actual resolved pods and entitlements. After a successful clean rebuild and inspection, add: “We have also removed the unused Apple Pay merchant configuration from the replacement build.” Retaining the Stripe dependency can still link PassKit after an unused merchant entitlement is removed.

This explanation concerns the native Apple Pay integration. Hosted Checkout wallet availability has not been physically tested and is not asserted here.

### Guideline 4 — Apple and Google authentication

We identified that the prior login and sign-up handlers opened the provider URL using the general external-browser handoff. The replacement source now uses an in-app system authentication session for both Apple and Google and returns to CarMazium through the validated application callback. The sign-up role is captured from the user’s selection when they begin the flow.

**Build and physical-device validation are pending.** Before sending a completion claim, record the replacement version/build and demonstrate Apple and Google login and sign-up, cancellation/retry, and signing out then signing in with another account. Confirm the resulting app remains in the supported in-app authentication flow on an actual iPhone.

Final evidence to insert after verification:

- Replacement version/build: **PENDING**
- iPhone model / iOS version: **PENDING**
- Tested entry points: Login → Apple; Login → Google; Sign up → Apple; Sign up → Google: **PENDING**
- Recording or screenshots, if supplied: **PENDING**

### Guideline 5.1.1(v) — account deletion

The replacement source makes account deletion accessible near the top of Settings and shows a positive completion message after the server confirms deletion. The intended reviewer path is:

1. Create or sign in to a disposable CarMazium account.
2. Open Settings.
3. Tap “Delete account” in the profile-header actions. The existing Danger Zone entry also remains available in the current candidate.
4. Read the permanent-deletion and retained-record explanation, type `DELETE`, and confirm.
5. Wait for the server result and the “Account deleted” confirmation; the app signs the user out.

The current implementation does not require an Apple/Google user to enter a local password that they may never have created. The current server may block deletion for active auction obligations; the actual behavior and resolution must be validated and disclosed accurately. Do not claim that all transaction, payment, dispute, or other records are erased: the UI states that some such records are retained.

The physical-device recording specifically requested in the rejection is **not yet available**. It must show the actual replacement build, sign-in or account creation, navigation to deletion, the whole deletion sequence, and final confirmation without edits that omit a step.

Final evidence to insert after verification:

- Replacement version/build: **PENDING**
- iPhone model / iOS version: **PENDING**
- Accessible recording URL or App Review attachment: **PENDING**
- Demo-account instructions, supplied through the appropriate private review field: **PENDING**
- Backend deletion/retention outcome for the disposable account: **PENDING**
- Sign in with Apple token-revocation behavior: **PENDING verification; an instruction to remove the app in iPhone Settings is not proof of server-side revocation**

Do not submit the auth/deletion sections as “fixed and tested” until the actual build and evidence are complete.

### Completed source-level validation, 18 December 2026

- Native authentication and subscription regressions: 42 passing tests.
- Existing stage-10 signup/account-role regression gate: 7 passing tests.
- Existing product-parity gate: passed.
- Account-deletion component tests: 11 passing tests, covering role visibility, deliberate confirmation, duplicate taps, server refusal, success confirmation and session-cleanup failure.
- Independent authentication re-review: 11 passing scenarios, including overlapping old logout/new login, cold callback route/error validation, and clearing a session after failed dealer setup.
- Production-configured iOS Expo export: succeeded, 3,852 modules and a Hermes bundle.
- Expo native-config introspection: generated iOS entitlements no longer contain `com.apple.developer.in-app-payments`; reviewed camera/photo purpose strings remain present and microphone permission remains absent.

These checks establish source and bundle behavior with mocked authentication/network responses where appropriate. They do not replace signing, inspecting the resulting IPA, provider testing on a real iPhone, or the requested physical-device deletion recording.

## B. Optional policy-clarification paragraph

Use this only if the owner selects the clarification-first option. It is not a claim that Apple has approved the current payment design.

> We have described all current charges above, including the listing packages, reports, and same-app Featured Boost. We understand these must be assessed separately from the vehicle price and physical services. Before changing the billing model, could you confirm which of the following require in-app purchase for the UK storefront: (a) retail listing publication, including the Basic package; (b) Standard/Premium packages containing a vehicle report and, for Premium, a Featured Boost; (c) the standalone vehicle report; (d) the standalone Featured Boost; (e) the successful auction transaction fee; and (f) the manual dealer-verification review fee? We are prepared to adjust the implementation and will not describe all car-related charges as exempt.

## C. Internal compliance assessment

This section is for the implementation team. It is not a legal guarantee or an Apple determination.

- **Featured Boost is the clearest IAP concern.** It buys advertising placement displayed in the same app. The advertising-management exception is narrow and does not cover an app merely because its users advertise cars.
- **Premium contains the same concern even if the standalone boost button is removed.** It includes a 28-day boost. Standard/Premium also include a report displayed and downloaded in the app.
- **Basic listing publication also needs explicit treatment.** The charge purchases same-app advertising publication; a physical car being advertised does not itself establish an exception.
- **A vehicle-history report is digital content in the current implementation.** Staff preparation does not by itself turn it into a service consumed outside the app. Do not claim that every report fee is exempt.
- **Physical transactions must be separated.** Vehicle price is paid directly to the seller; delivery/recovery and physical inspection are consumed outside the app. Explain the auction fee and manual verification review by their actual service and charge trigger. Do not promise an exemption for every platform fee.
- **Warranty orders require their actual product classification.** The code sells a vehicle warranty order through an identified broker. Do not treat it as a software unlock or claim regulatory approval from this source audit.
- **Enterprise-only status is unsupported.** The app serves consumers and sole traders as well as dealerships, and has no enterprise subscription product. Staff accounts alone do not make the whole app eligible for the enterprise exception.
- **Website-paid access still matters.** Paid listing tiers, reports, boosts and completion states carry across platforms. Hiding purchase buttons is not automatically enough under the multiplatform/free-companion provisions.
- **Storefront-specific rules must remain specific.** Do not apply the US external-link permission or EU terms automatically to UK distribution.

### If preserving the current digital features with IAP

Inventory and replace every applicable native entry point, including new listings, draft publication, imports, cross-listing from auction, report upsells, standalone boosts, and bundled benefits. Use actual App Store product definitions and server-verified transaction ownership before granting benefits. Restore/duplicate-payment behavior and existing website-purchased access must be specified. A TypeScript-only change is not a completed IAP implementation; native build, App Store setup, sandbox review flow, and server validation remain necessary.

### If reducing iOS scope

Document exact removed purchases and digital unlocks, existing entitlement behavior, metadata changes, and remaining routes before approval. Do not secretly disable a feature only for reviewers. Do not leave direct routes or bundled products that contradict the proposed scope.

## D. Source evidence

### Application source

Paths below are relative to the repository root. The baseline audit searched native and backend source and the Prisma schema for recurring/subscription billing; the matches were event subscriptions and explicit “No subscriptions” copy, not a paid subscription product. Source evidence cannot establish absence of unrelated historical Stripe-account records, but the audited app has no subscription-access implementation.

| Evidence | Files |
| --- | --- |
| One-off pricing contract and “No subscriptions” copy | `carmazium app/carmazium app/src/constants/pricing.ts`; `carmazium app/carmazium app/src/screens/main/PricingScreen.tsx`; `src/app/pricing/page.tsx` |
| Native Stripe payment types and endpoint | `carmazium app/carmazium app/src/lib/paymentsApi.ts` |
| New retail listing and seller report PaymentSheets | `carmazium app/carmazium app/src/screens/sell/SellCarFlowScreen.tsx` |
| Existing draft listing fees | `carmazium app/carmazium app/src/hooks/useListingFeePayment.ts`; `carmazium app/carmazium app/src/screens/seller/SellerListingsScreen.tsx` |
| Import and auction-to-retail fees | `carmazium app/carmazium app/src/components/ImportListingModal.tsx`; `carmazium app/carmazium app/src/screens/seller/SellerAuctionsScreen.tsx` |
| Auction buyer fee | `carmazium app/carmazium app/src/screens/main/PurchaseFlowScreen.tsx`; `carmazium app/carmazium app/src/screens/main/AuctionCompleteScreen.tsx` |
| Standalone boost entry points | `carmazium app/carmazium app/src/screens/sell/MyListingDashboardScreen.tsx`; `carmazium app/carmazium app/src/screens/seller/SellerListingsScreen.tsx`; `carmazium app/carmazium app/src/screens/main/DealerInventoryScreen.tsx` |
| Report display, PDF download, and hosted checkout | `carmazium app/carmazium app/src/screens/vehicle/VehicleDetailScreen.tsx`; `carmazium app/carmazium app/src/lib/hpiApi.ts`; `carmazium app/carmazium app/src/components/StripeCheckoutModal.tsx` |
| Dealer verification and legacy payment recognition | `carmazium app/carmazium app/src/screens/main/DealerKYCScreen.tsx`; `backend/src/dealers/dealers.service.ts` |
| Physical service checkout | `carmazium app/carmazium app/src/screens/main/CustomerServiceJobDetailScreen.tsx`; `carmazium app/carmazium app/src/lib/servicesApi.ts`; `backend/src/services/services.service.ts` |
| Warranty checkout | `carmazium app/carmazium app/src/screens/main/WarrantyScreens.tsx`; `backend/src/warranties/warranties.service.ts` |
| Server-derived charge amounts, rejected vehicle-price payments, report ownership rules, and web report-email checkout | `backend/src/payments/payments.service.ts`; `backend/src/payments/payments.controller.ts`; `backend/src/payments/dto/create-payment-intent.dto.ts` |
| Boost duration and same-app placement | `backend/src/featured-boost/featured-boost.service.ts` |
| Signed-in report access, including legacy content | `backend/src/hpi/hpi.controller.ts`; `backend/src/hpi/hpi.service.ts` |
| Administrative fee waivers | `backend/src/free-listings/free-listing-grants.service.ts` |
| Stripe version and baseline merchant configuration; working-source removal of unused merchant identifier | `carmazium app/carmazium app/package.json`; `carmazium app/carmazium app/app.json`; `carmazium app/carmazium app/App.tsx` |

All seven audited `initPaymentSheet` call sites omit `applePay`: the listing-fee hook; two calls in SellCarFlow; ImportListingModal; SellerAuctions; AuctionComplete; and PurchaseFlow.

### Version-specific Stripe proof

- [Stripe React Native v0.50.3 podspec](https://github.com/stripe/stripe-react-native/blob/v0.50.3/stripe-react-native.podspec): unconditionally depends on `StripeApplePay` with version constraint `~> 24.19.0`. Retrieved file blob SHA: `f71dfe11f15538e73c98233a58b92972004978f4`.
- [StripeApplePay 24.19.0 podspec](https://github.com/stripe/stripe-ios/blob/24.19.0/StripeApplePay.podspec): explicitly includes `PassKit` among linked frameworks. Retrieved file blob SHA: `3a3bc385de99d792c5e60fd25a5eaec8aa283f08`.
- [Pinned PaymentSheet implementation](https://github.com/stripe/stripe-react-native/blob/v0.50.3/ios/StripeSdkImpl%2BPaymentSheet.swift): configures `configuration.applePay` only if `params["applePay"]` exists.
- [Pinned Expo Stripe plugin](https://github.com/stripe/stripe-react-native/blob/v0.50.3/src/plugin/withStripe.ts): maps the merchant identifier to `com.apple.developer.in-app-payments`; that is entitlement configuration, not a checkout implementation.
- [Stripe’s official React Native PaymentSheet guide](https://docs.stripe.com/payments/accept-a-payment?payment-ui=mobile&platform=react-native): its Apple Pay instructions separately require merchant/certificate setup and `ApplePayParams` in `initPaymentSheet`.

The SDK constraint proves the dependency path for this source candidate. The exact resolved native patch version and actual replacement binary still require the build’s dependency output and binary/entitlement inspection.

### Official Apple references

- [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/): 3.1.1 (digital purchases), 3.1.3(b) (multiplatform), 3.1.3(c) (enterprise), 3.1.3(e) (physical goods/services), 3.1.3(f) (eligible free companions), 3.1.3(g) (advertising), and 5.1.1(v) (account deletion).
- [Apple In-App Purchase design guidance](https://developer.apple.com/design/human-interface-guidelines/apple-in-app-purchase): distinguishes digital IAP from payments for physical goods/services.
- [Account deletion guidance](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion): in-app initiation, deletion rather than deactivation, reasonable confirmation, and relevant Sign in with Apple handling.
- [ASWebAuthenticationSession](https://developer.apple.com/documentation/authenticationservices/aswebauthenticationsession): system-supported authentication sessions.
- [SFSafariViewController](https://developer.apple.com/documentation/safariservices/sfsafariviewcontroller): in-app web presentation and related authentication guidance.
- [PassKit](https://developer.apple.com/documentation/passkit): framework supports Apple Pay and Wallet functionality; framework presence alone does not establish an exposed payment flow.
- [Provide information for a complete review](https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review): accurate Notes, business model, access, and supporting material.

## E. Additional functional findings if the current digital Stripe routes remain

1. `VehicleDetailScreen` offers a report checkout to signed-in viewers but calls seller-only `/payments/hpi-checkout`. The current backend requires listing ownership/authorized dealer access, so an unrelated buyer will be rejected. The distinct buyer emailed-copy endpoint exists on web but is not wired into native.
2. `StripeCheckoutModal` recognizes `/checkout/success` and `/checkout/cancel`. Current HPI Checkout returns to `/sell?hpi_success=...`, and boost Checkout returns to the relevant inventory page with `boost=success`; these do not match that success handler. Select the billing route first, then repair any retained route and test its actual completion state.

These findings have not been represented to Apple as fixed. They should not be used to justify unverified claims about payment success or the replacement build.
