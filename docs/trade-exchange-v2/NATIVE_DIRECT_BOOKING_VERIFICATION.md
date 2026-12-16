# Native direct-booking controls — 3 December 2026

Continues draft #1061 and existing #1052/#1054. Main through `b74d1320e1f0780c3432d50b20f9c89009b0755c` was incorporated in merge `c45d18126bff0e3f066fce0901d0bf10a21fa836`, preserving the protected listing-edit, dealer Counter Back and approved account-notice changes. Merge conflicts retained both additive Prisma models and both environment examples; reviewed knowledge fingerprints were refreshed. No migration or deployment was run.

## Implemented

The existing native customer/provider job pages now use a shared direct-booking panel. Providers can confirm or decline an eligible unpaid booking; customers can cancel unpaid bookings and continue to server-enabled **sandbox** Checkout. Amounts and 9%/91% allocations come from the immutable backend booking. Invalid totals, wrong job identity, invalid deadlines and unavailable status fail closed.

Direct jobs hide legacy quote-selection/reopening instructions and legacy change-request controls. Historical jobs keep their existing lifecycle. Paid policy-1 bookings retain private evidence/code/completion and customer confirmation controls. No new dashboard, identity, business profile or rating is introduced.

Checkout requires both server availability and explicit test mode; its response must also attest test mode. Only the existing strict Stripe-host or same-job paid-return classifier is accepted. Browser opening is never treated as payment evidence. Foreground return re-reads server status.

Synchronous locks prevent repeated checkout/action requests. Job/account unmounts, newer reads and old confirmation dialogs invalidate pending work. Deadlines are checked again when a provider accepts the confirmation dialog. Failed refreshes remove stale actions; checkout errors survive the follow-up refresh. Provider job refresh now rejects older responses and offers retry after failure.

## Automated verification

- New direct-booking suite: **39 passed**, using actual React Native components and existing job screens with synthetic API/Linking fixtures. Covers role/flag/state restrictions, corrupt amounts, repeat taps, malicious redirects, already-paid return, stale responses/dialogs, deadlines, offline retry, historical-job compatibility and policy-1 completion retention.
- Final dashboard/service regression suite: **131 passed**, including the 39 new direct-booking cases above. Native TypeScript and isolated fixture syntax passed. CI results are recorded in #1061; do not add overlapping totals.
- Actual shared Button and panel styles pass at least 4.5:1 text contrast in light/dark provider/customer states, 16sp text and at least 48dp controls.
- Native and web TypeScript passed. Web route types were regenerated after removing stale generated types for the earlier deleted local comparison fixture; no product source fix was needed.
- The first CI pass caught an old source-spelling assertion for the native quote guard. The guard test now executes the actual permission expressions across statuses, strict permission values and direct-booking restrictions, retaining the server permission checks.
- Native TypeScript passed. Merged Prisma validation/generation, backend TypeScript, 96 targeted backend tests and 20 listing-edit/Counter Back/comparison regressions also passed before this native change.
- CI runs the new suite, both isolated-fixture syntax checks and a full native TypeScript check.

## Actual Android emulator evidence

BlueStacks `emulator-5554`, separate Expo Go, actual copied component sources; screenshot source hashes are in [the evidence manifest](evidence/native-direct-booking-controls.json).

The fixture disables network access and supplies synthetic in-memory bookings. It verified provider confirmation and resulting awaiting-payment state, customer Checkout failure persistence, offline fail-closed controls, both themes and 130% Android text. Screenshots were visually inspected; text wraps, buttons expand for enlarged labels and content remains readable.

- [Light provider](evidence/direct-booking-android-light-provider.png)
- [Light customer Checkout error](evidence/direct-booking-android-light-checkout-error.png)
- [Dark provider](evidence/direct-booking-android-dark-provider.png)
- [Dark enlarged provider](evidence/direct-booking-android-dark-large-provider.png)
- [Dark enlarged customer](evidence/direct-booking-android-dark-large-customer.png)
- [Dark enlarged offline state](evidence/direct-booking-android-dark-large-offline.png)

Original font scale **1.0** was restored and verified. Owned Metro processes were stopped and the owned port-8090 ADB reverse removed. The installed `uk.carmazium.app` identity, app data/accounts and all databases were untouched.

## Acceptance boundary

This is implemented native booking control and fixture/device readability verification. It does **not** establish authenticated native booking/Checkout return acceptance, a full native comparison/calculator/booking journey, all four native categories, actual staff sign-in, a physical device or store-binary acceptance. Earlier authenticated browser and mixed browser/native policy-1 evidence remains in [POLICY1_AUTHENTICATED_JOURNEYS.md](POLICY1_AUTHENTICATED_JOURNEYS.md).

No Supabase or Stripe traffic, payment, account change, production migration/deployment, live marketplace activation or store release occurred in this continuation. Main's already-approved account-notice configuration was preserved, not activated by this task.

Weighted acceptance stays **47.95% complete / 52.05% remaining**; #1052 stays 4/7 and #1053 uncredited. Real routing/geography, full native and staff/physical-device journeys, disputes/chargebacks/bank payouts/commercial approval and coordinated cutover remain open.

CI follow-up: the existing staging-only direct-booking and live-payment-disabled knowledge statements were reviewed against the native controls; no model-policy change was required. The customer-screen source fingerprint was refreshed. The complete provider workflow guard suite passed **81 tests**, including actual-expression permission checks; the knowledge check verified **118 source fingerprints**. The initial head's backend failure was this stale fingerprint, while its separate PostgreSQL and runtime-image checks passed. Final-head CI supersedes that initial run and is recorded on #1061.

The provider foreground refresh is restricted to unpaid direct bookings. Android document picking backgrounds the app too; an in-progress job must keep its completion panel, selected evidence and picker lifetime intact. A rendered screen regression verifies that this foreground event does not reload or unmount the active evidence panel.
