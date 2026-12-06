# Direct booking implementation and verification — 2 December 2026

Parent #1046; booking task #1052; draft PR #1061. This extends the capacity-hold work after merged PR #1057; it is not a production activation report.

## Implemented

An authenticated customer can convert an unexpired, address-specific quotation hold into the existing ServiceJob. The selected provider can confirm or decline, and the customer can cancel before payment. Instant mode records provider confirmation immediately; provider-confirmed mode reserves capacity while awaiting a response. Unpaid requests expire without reopening for competitive quotes.

One shared business and existing capability remain authoritative. The booking extension links the immutable hold/quotation to the existing job; its append-only events preserve request, confirmation, decline, cancellation and expiry. No service bid or payment record is fabricated.

Creation rechecks quotation ownership, accepted price, publication, current eligibility, service-date insurance, availability and capacity within the capability lock. A customer advisory lock protects their active-job limit and duplicate submissions. Exact retries return the same booking; changed vehicle/price details cannot overwrite it. Already accepted prices survive later provider price revisions.

Legacy quote acceptance now acquires the same capability lock and respects active holds/direct bookings. Database triggers prohibit reopening a direct booking as OPEN or inserting/updating competitive ServiceQuote records for it. The old change-request endpoint rejects direct bookings; their current cancellation action uses the new state transition. Existing job history receives additive direct-booking metadata.

The existing customer and provider job pages display the direct-booking controls and exact quoted price. Checkout remains inactive; the 9%/91% allocation is labelled as subject to approved tax/payment arrangements. No new dashboard, business account or public profile was created.

## Verified evidence

- 40 PostgreSQL/calendar checks passed (31 database integration checks and 9 calendar checks), including duplicate conversion, owner isolation, price-change preservation, provider confirmation, cancellation, expiry, database bidding/history guards and a real legacy-acceptance-versus-hold row-lock race.
- 82 existing service/staff/calendar regression checks passed; these overlap the nine calendar checks above and must not be summed as independent tests.
- Three additional compatibility tests passed: flag-off pre-migration history, correct pending-provider labels, and rejection of the legacy direct-booking cancellation path.
- Backend/frontend TypeScript and changed-component ESLint passed.
- Seven-table PostgreSQL 17 backup/restore matched rows/checksums, RLS and all seven immutable triggers: [results](evidence/direct-booking-backup-restore.json).
- The two authorised real test logins were used with the existing shared business identity on the laptop's isolated API/database. Eligibility, insurance, prices and road routes were explicitly synthetic staging fixtures. This is not proof of live insurance approval or actual routed mileage.
- All four categories completed customer request, provider confirmation, customer status retrieval and cancellation on the real application pages. Screenshots cover 1440px and 390px without horizontal overflow. No production records, payment calls or store releases were changed.

| Category | Results | Customer desktop | Provider mobile |
| --- | --- | --- | --- |
| Delivery | [JSON](evidence/direct-booking-delivery.json) | [Screenshot](evidence/direct-booking-delivery-customer-confirmed-1440.png) | [Screenshot](evidence/direct-booking-delivery-provider-confirmed-390.png) |
| Collection | [JSON](evidence/direct-booking-collection.json) | [Screenshot](evidence/direct-booking-collection-customer-confirmed-1440.png) | [Screenshot](evidence/direct-booking-collection-provider-confirmed-390.png) |
| Recovery | [JSON](evidence/direct-booking-recovery.json) | [Screenshot](evidence/direct-booking-recovery-customer-confirmed-1440.png) | [Screenshot](evidence/direct-booking-recovery-provider-confirmed-390.png) |
| Inspection | [JSON](evidence/direct-booking-inspection.json) | [Screenshot](evidence/direct-booking-inspection-customer-confirmed-1440.png) | [Screenshot](evidence/direct-booking-inspection-provider-confirmed-390.png) |

The transport test minimum was £50 at £1.25/mile: the mocked two-mile postcode estimate was £50; the mocked 50-mile full-address route was £62.50. Inspection used one location and a £200 package. These are test figures, not published provider offers.

Browser testing found a missing pre-existing staff-permissions migration in the isolated database. Applying the repository's 20260919_tradexchange_team_business_identity.sql locally resolved the job-detail error. Test sessions were reauthenticated normally when invalidated; account switching in the harness required a fresh page initialization. Repeated test navigation hit analytics heartbeat rate limits; the booking API requests succeeded. No production authentication policy was weakened.

## Migration and rollback

Additive migration: 20261202223000_marketplace_direct_bookings, after quotation and hold migrations. It adds two private tables and preserves existing jobs/account/financial records. Apply all dependencies in staging before enabling any reservation flag. CI rehearses seven-table backup/restore.

TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED defaults false; the marketplace and hold flags also remain off in production. Roll back by disabling activation and restoring the previous application build while retaining immutable booking/history tables. Do not drop recorded bookings or financial history. Existing direct bookings would require the new controls or administrative support during rollback; test their access before public activation.

## Not complete / release blockers

- Stripe test checkout, payment webhooks, refunds, disputes, completion evidence/codes, payout and reconciliation have not been accepted end to end.
- VAT, processing-cost responsibility, commercial cancellation terms and regulated marketplace payment arrangements remain unresolved live-activation gates.
- Staff-delegated direct-booking management, notification delivery and active-hold recovery need further integration.
- Legacy rescheduling/admin date changes need capacity coordination; this increment verifies legacy acceptance only.
- Real road-routing and geographic coverage acceptance, provider-publication journeys, public-profile address privacy and native Android/iPhone/Windows journeys remain outstanding.
- Pending-provider status is additive API metadata; older app clients have not yet been upgraded/tested for the new controls.
- No production migration, direct-booking activation or payment activation has occurred. This draft is not commercially operational and does not establish 100% project completion.

The last weighted project assessment remains approximately 44%; this increment does not change it without reviewing the documented area acceptance gates. Earlier paid model-evaluation usage still awaits invoice reconciliation.
