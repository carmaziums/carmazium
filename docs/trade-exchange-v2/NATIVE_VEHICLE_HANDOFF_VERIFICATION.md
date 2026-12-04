# Native selected-vehicle booking handoff — 4 December 2026

Existing draft PR #1061, branch `feat/tradexchange-direct-bookings`. Starting commit `0efee929377ab0fecd61f27198e62eef82c0fafd`.

## Problem and change

With the marketplace preview enabled, native service links discarded the selected listing and vehicle. Selecting a comparison result also replaced those details with route inputs. Existing vehicle/purchase buttons bypassed the flag and opened the legacy request form. Direct marketplace bookings accepted only free text, with no listing association.

Native links and existing purchase buttons now enter the same gated marketplace and retain the bounded listing, registration and description through comparison, provider selection, sign-in return, address quotation and booking. Self-collection remains available for linked transport, creates no service job, and does not mark the vehicle collected. With the marketplace flag off, the existing request form and its account-scoped drafts still run.

Direct bookings accept an optional listing ID. They reuse the existing service-job listing-access rules inside the booking transaction: transport requires a seller/buyer/winner/accepted-offer relationship; inspection can additionally link an active public listing. Deleted or missing listings are rejected. Stored make/model/year/registration come from the listing; a conflicting supplied registration is rejected. The booking retains its listing association, and retry checks prevent changing it or creating a second job. Existing unlinked bookings retain their prior registration matching.

Vehicle context does not enter comparison, quotation or hold requests, and is excluded from shared public profile URLs. No price, payment status, address or booking authority is trusted from a deep link.

## Verification

- 66 native rendered/navigation checks passed across marketplace journeys, app links, directory/purchase entry, and dealer self-collection. All four categories retain vehicle context through booking; guest sign-in preserves it; public sharing omits it. Flag-off legacy self-collection and draft checks pass.
- 99 actual PostgreSQL marketplace integration cases passed in the existing disposable local database. Twelve credential-dependent external tests were explicitly skipped; they are not claimed here.
- 80 existing service unit/regression cases passed. The final registration fallback adjustment was followed by rerunning the two new PostgreSQL linkage cases successfully.
- Native and backend TypeScript passed; backend build passed.
- 119 reviewed assistant knowledge source fingerprints passed, including the extracted shared vehicle-access helper.
- BlueStacks / Expo Go ran the actual native marketplace components at phone width in light mode with a synthetic, in-memory API and network disabled. Delivery was tapped through comparison, provider, both address fields, price confirmation, availability, window/price acceptance, hold and direct booking. The prefilled registration and description remained visible and readable. Screenshots show the vehicle form and resulting fixture booking.
- The Android run used no credentials, production API, Stripe, storage uploads or real booking. The original installed CarMazium application was not replaced. Backend authorization and database persistence were tested separately above.

Evidence: [selected vehicle](evidence/vehicle-handoff-20261204/android-selected-vehicle.png), [fixture booking](evidence/vehicle-handoff-20261204/android-booked-fixture.png), [source/test manifest](evidence/vehicle-handoff-20261204/verification.json).

## Remaining work and release limits

This closes the identified native selected-vehicle defect, not the compound #1054 programme gate. Web handoff parity, full authenticated native booking/Checkout/completion acceptance, saved-provider integration, all legacy email/notification entry points, compatibility and release checks remain to be completed. The programme score remains 55.21% verified / 44.79% remaining; no new compound acceptance credit is claimed.

No production deployment, merge, store release, production booking activation or live marketplace payment occurred. CI results for the pushed commit are recorded on PR #1061.
