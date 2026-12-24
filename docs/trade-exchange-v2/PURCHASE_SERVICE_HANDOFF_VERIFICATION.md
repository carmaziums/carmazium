# Purchase-linked service handoff — 4 December 2026

Continues draft PR #1061 from 92e387c8d1942081c84fc913498efe931ccc3474. This checkpoint implements the purchase-source boundary identified in WEB_VEHICLE_HANDOFF_VERIFICATION.md.

## Behaviour

The gated website ArrangeDelivery and ArrangeInspection actions resolve the purchase through a private, authenticated, read-only endpoint before entering provider comparison. The native purchase-detail delivery action and auction inspection action use the same response contract. Eligible existing service requests reopen their original job page. The native purchase detail resolves the source from its listing because its existing API does not expose auctionId.

The server validates the canonical purchasing account, accepted retail offer or ended/non-refused auction, listing and sale ownership, auction buyer fee and pre-approved-handover inspection window. These checks run again inside booking conversion with purchase/listing locks. Booking serializes against the shared legacy customer job-slot lock, retains sourceAuctionId/sourceOfferId, rejects competing active purchase requests and preserves immutable same-hold retries. Changing or omitting the purchase source cannot reinterpret an existing booking. Pricing, address and capacity requests do not receive vehicle/source identity; the initial read-only purchase check and final booking do.

Existing source relations and partial uniqueness constraints remain in use. No schema or migration was added. The auction inspection source is retained for the existing inspection/refusal relation and sale-cancellation service checks. This does not establish completion, refusal, refund or collection.

## Verified locally

- 296 dashboard/service regression cases passed. This includes 22 actual web-button/native-hook purchase cases and three purchase-detail routing/eligibility checks; the latter isolate the navigation hook, which has separate actual-hook coverage. Four actual-component booking journeys retain the source to the final payload. Counts overlap.
- 36 purchase/legacy hardening unit cases passed across two backend suites.
- Website, native and backend TypeScript passed. Shared web/native contract parity, 119 reviewed knowledge fingerprints and whitespace checks passed.
- Actual laptop Chrome passed auction delivery, accepted-offer delivery, auction inspection and read-only existing-job recovery with actual React components and synthetic in-memory APIs/auth. Nine layout cases passed at 320–1440px, light/dark and 130% text. Entry and enlarged-text screenshots were visually inspected. No external HTTP request or real booking/payment occurred.
- The older self-collection regression harness initially lacked the newly imported navigation hook. Its isolation was updated, and both existing self-collection checks and new fee/service gating checks pass.
- The first PostgreSQL run passed 273 cases and exposed one invalid concurrency fixture: duplicate same-provider/day holds are already forbidden. The fixture now first verifies that guard, then competes valid dates one week apart to exercise purchase-wide conversion. No production guard was weakened.
- PostgreSQL integration cases cover source retention, read-only context with bookings disabled, ownership, same-hold recovery, competing holds, changed eligibility, mismatched listing, no payment/bid creation and auction inspection linkage. Final executed results are recorded in the exact-head CI block on PR #1061. The local database suite was not run because no disposable local credential was established.

[Browser evidence and source hashes](evidence/purchase-service-handoff-20261204/verification.json)

[Purchase entry](evidence/purchase-service-handoff-20261204/delivery-sourceAuctionId-entry.png) · [Enlarged text](evidence/purchase-service-handoff-20261204/delivery-dark-enlarged.png) · [Inspection](evidence/purchase-service-handoff-20261204/inspection-light-390.png)

Reproduce: start scripts/marketplace-vehicle-browser-fixture.mjs, then run scripts/verify-marketplace-vehicle-browser.cjs --purchase against laptop Chrome CDP 9223. The fixture binds only loopback 3115, expires after 20 minutes and uses no real credentials. The verifier owns and closes its tab. Previous checkpoint evidence is preserved.

## Remaining acceptance

Delegated staff purchase booking remains blocked: new direct-booking customer ownership is the canonical purchasing account, not an employee's personal account. A complete business-customer access model and associated historical-job permissions need joint verification before enabling staff purchases. Flag-off legacy behaviour remains unchanged.

The native accepted-offers screen still has its separate seller-delivery request; it does not yet expose the independent provider entry before a Sale/purchase record exists. Native purchase-detail delivery and auction inspection are connected, but a new installed-app/authenticated end-to-end purchase-source journey is not claimed by these component checks. Actual completion/refusal and cancellation matrices, saved providers/reviews and full normal-app continuity remain open.

#1054 stays 1/4 (inventory only); **55.21% verified weighted component acceptance / 44.79% remaining**. The compound criterion earns no partial credit. No production merge, deployment, migration, store release, live booking/payment activation or account change occurred.
