# Native accepted-offer transport and emergency switches — 4 December 2026

Continues draft PR #1061 from 0c201f8feed57e77b34ec1f3a1e8632a428651d8.

## Behaviour

The native buyer's accepted-offer card now exposes **Find transport providers** while the marketplace preview is enabled. It works with an OFFER_ACCEPTED listing before a Sale record exists and with a SOLD listing, without creating or completing a vehicle sale. Seller-arranged delivery remains its separate existing option. The server verifies the accepted offer and listing, recovers an eligible existing job or returns the source-aware marketplace journey. Missing/changed eligibility, cancelled offers, account changes and duplicate taps cannot use an old response.

New marketplace capacity checks, holds and booking conversions now honour the existing delivery/inspection emergency switches. Collection and recovery use the delivery switch. Purchase preflight blocks new requests during a pause but can reopen existing eligible jobs. Existing booking lookup, same-hold recovery, provider eligibility/confirmation and unpaid cancellation remain available. No production switch value was changed.

## Verification

- 308 dashboard/service cases passed, including 34 purchase-entry cases. Twelve new accepted-offer cases exercise the actual component and hook: enabled/disabled and state gates, pre-sale and sold listing, source retention, duplicate taps, existing-job routing, cancellation/account changes and paused-service retry. Counts overlap.
- 84 focused backend cases passed across catalogue, purchase and service-availability suites. Four category controls test the emergency switch; a positive existing-booking control preserves recovery eligibility.
- Backend and native TypeScript passed; shared API contract and 119 reviewed knowledge fingerprints passed. Final full database/build/security results are in the exact-head CI block on PR #1061.
- New actual PostgreSQL coverage tests pausing between quote/hold/booking, unchanged unused holds, read-only purchase rejection, existing-job reopening, immutable retry, cancellation and no payment creation. Inspection purchase context and conversion are also tested while inspection is paused. These run only against the disposable CI database.
- Android emulator / Expo Go completed the actual accepted-offer component, read-only resolution, comparison, shared provider, postcode price, full-address price, date/window, hold and direct-booking result. The in-memory API rejects the final request if offer or listing identity is missing/changed. The synthetic account, navigation adapter, routes and API do not establish a full authenticated production-app journey.
- Phone-width 390 dp, dark mode with Android font scale 1.3, and light-mode entry at 1.0 were inspected. Entry button height was 52 dp, with readable labels and wrapping. Original font scale 1.0 was restored. No real booking, payment, storage object, account or application identity changed.

[Machine evidence and source hashes](evidence/accepted-offer-native-20261204/verification.json)

[Light entry](evidence/accepted-offer-native-20261204/accepted-offer-light.png) · [Dark enlarged entry](evidence/accepted-offer-native-20261204/accepted-offer-dark-130.png) · [Booking](evidence/accepted-offer-native-20261204/booking-dark-130.png) · [Synthetic result](evidence/accepted-offer-native-20261204/completed-dark-130.png)

Reproduce with native scripts/marketplace-emulator-fixture.mjs --accepted-offer --phone [--dark]. This mode uses loopback Metro port 8094, disables application fetch and rejects --http. The regular and real-auth HTTP modes remain separate.

## Staff access review and remaining work

Dealer roles currently distinguish VIEW_PURCHASES and PAY_AUCTION_FEE. Existing TradeTeamAction permissions apply to provider/contractor work (view/chat/quote/manage/complete), not a business buying a service. Simply substituting the business owner ID in the booking endpoint would leave quotations, capacity, historical customer jobs, checkout, cancellation, completion and audit acting-user attribution inconsistent.

Delegated customer authority therefore remains blocked pending a coherent permission model and end-to-end checks. This checkpoint adds no staff permission, duplicate account or personal copy of a business job. Full normal-app authentication/Checkout/completion/refusal/cancellation, saved providers/reviews and coordinated cutover remain open.

**55.21% verified weighted component acceptance / 44.79% remaining; #1054 stays 1/4.** No partial credit for the compound gate. No merge into main, production deployment/migration, store release or live booking/payment activation.
