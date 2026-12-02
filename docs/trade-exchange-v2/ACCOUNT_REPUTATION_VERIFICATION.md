# Unified account reputation — implementation and verification

2 December 2026. Development branch `feat/tradexchange-direct-bookings`, PR #1061, parent #1046.

## Implemented

The existing `SellerProfile`/`SellerReview` reputation extension remains the canonical account review store. It is not a new business identity. Delivery, collection, recovery, inspection, vehicle and account views consume its arithmetic review average, rounded to one decimal.

Legacy service review routes retain their original `service_reviews` records, IDs, job provenance, authors, comments and timestamps. A transaction trigger projects each receipt into exactly one canonical review, using a deterministic source-review ID. Profile submissions for a service-only interaction use that same job receipt, including edits. This preserves older app/job screens and prevents double counting between entry points.

`ContractorProfile.rating/totalReviews` and the old `SellerProfile.reliabilityScore` API field are compatibility caches of the same account reviews. The former weighted star score has been retired. Response rates, response times and sales totals remain independent operational statistics. Database guards prevent old code or client cache writes from restoring a different score. Adding provider capabilities inherits existing account reputation.

The legacy seller-review endpoint now delegates to shared completed-interaction validation; an explicitly supplied vehicle listing must match a completed interaction. Direct anonymous/authenticated table mutations are revoked because the previous policy permitted inserts with `WITH CHECK true`. No current web/native source uses direct Supabase writes to this table.

The marketplace card displays “Overall account rating” or “No account reviews yet”. Public profile, personal dashboard and native seller screens use overall-rating terminology. The public seller page no longer presents a second weighted score beside customer stars. Profile/review reads no longer retain a stale 60-second server cache after an edit.

## Migration

`backend/prisma/migrations/20261202235000_unified_account_reputation/migration.sql`

- Transactional, with 3-second lock acquisition and 30-second statement limits.
- No account merges, profile duplication, review deletion or financial changes.
- Requires the existing 20260919 service review baseline.
- Stops on ambiguous historical profile/service overlap, self-reviews, identity collisions or invalid ratings instead of guessing.
- Preserves original service timestamps at source; the existing canonical timestamp column has millisecond precision.
- Repeated application does not duplicate canonical reviews.
- Existing service review history cannot be deleted through the legacy receipt store.
- Migration applied only to isolated synthetic databases. Production remains unchanged.

Before release, repeat production aggregate/provenance preflight, take a verified backup, and coordinate migration with the new review endpoints. Pause review submissions during cutover if necessary; preserve read access and unrelated transactions. Do not restore the previous permissive write grants.

For application rollback, retain canonical reviews, source receipts and cache guards. Returning to old review-writing code requires pausing those write endpoints until compatible validation is restored; the old seller endpoint lacks completed-interaction checks. Do not reverse the backfill or delete post-cutover feedback. A full backup restore is a disaster-recovery measure and requires reconciliation of subsequent legitimate writes, not an ordinary code rollback.

## Verified evidence

- 90 focused checks passed across six suites: shared profiles, pricing catalogue, account reputation PostgreSQL integration, provider/booking PostgreSQL integration, reputation arithmetic and reviewed support knowledge.
- Final migration/cache hardening: all 11 real PostgreSQL reputation checks passed again, including attempts to overwrite both compatibility caches.
- Existing service lifecycle PostgreSQL suite passed in the regression run.
- Full backend unit sweep: 2,566 passed; the sole failure was the required knowledge-fingerprint refresh. Facts were reviewed, the manifest updated and that check passed on rerun. This is not described as a clean full-suite run; CI must confirm the final commit.
- Backend, web and native TypeScript checks passed. Backend build passed.
- Seven-table synthetic backup/restore matched row counts and ordered-content hashes; five reputation/compatibility triggers and restricted insert grants were retained. See [restore evidence](evidence/account-rating-restore.json).
- Authenticated browser journey used the authorised customer login and an isolated completed service/payment record. The existing job page submitted a four-star review through the real backend. Shared profile and all four marketplace API categories returned the same average and count.
- Editing from the actual shared-profile form changed the rating to three, then four, while the count remained one.
- Actual rendered screenshots at 1440px and 390px; no mobile horizontal overflow. See [browser evidence](evidence/account-rating-browser.json).

The completed job, payment state, prices, eligibility and feedback used here are explicitly synthetic isolated test data. No genuine review was fabricated or published on production. This tests the real application flow, not live commercial service completion or a bank payout.

| Actual interface | Desktop | Mobile |
| --- | --- | --- |
| Shared profile | [Screenshot](evidence/account-rating-profile-desktop.png) | [Screenshot](evidence/account-rating-profile-mobile.png) |
| Provider marketplace | [Screenshot](evidence/account-rating-card-desktop.png) | [Screenshot](evidence/account-rating-card-mobile.png) |

## Still required

Final CI, independent review of migration/moderation/retention compatibility, production preflight and coordinated deployment; actual Android/iPhone runtime verification. Administrative review moderation has not been newly implemented by this change. The prior public profile street-address exposure remains a separate marketplace activation blocker.

The wider Trade Exchange project is not complete. Direct booking checkout/webhook integration, production routing and coverage, completion/dispute/refund/payout acceptance, native end-to-end testing and commercial activation conditions remain open. Marketplace/live-payment flags remain disabled in production. No completion percentage is increased merely for this commit.
