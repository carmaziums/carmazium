# Staff purchase execution core - 4 December 2026

Continues draft PR #1061 from b9fe34516dbdaec69c3bf27a950d0d644ce80ce0.

## Change and identity

The previous owner-grant checkpoint stored permissions but the marketplace still treated the signed-in staff member as the purchasing customer. A separate default-off TRADEXCHANGE_STAFF_PURCHASES_ENABLED backend preview now resolves an explicit dealer workspace to its canonical owner, requiring active membership and a fresh owner grant.

Purchase context, quotation persistence, availability, capacity reservation/cancellation, booking conversion/read, unpaid booking cancellation and sandbox checkout use that canonical customer. No workspace or personal workspace retains personal identity; staff roles never infer an employer. Customer grants cannot give provider-side booking access. Booking lifecycle events record the actual staff actor. A separate immutable private action ledger records business, actor, membership, grant revision, action and resource without changing the existing booking-status event semantics or payment identity.

The owner preparation API/UI continue to state delegationActive:false. The normal customer journey is not fully integrated; the new switch is false in the template and has not been enabled in any running environment.

## Revocation and concurrency

Persistent mutations take the existing membership row lock before capability/job locks and re-read grants inside the transaction. Owner grant changes and membership removal serialize on the same row. Business and actor rows are protected against concurrent deletion/change for the transaction. An operation already holding authority may complete before revocation commits; later operations fail. No claim of retroactive cancellation is made.

Quotation creation checks again after external routing. Checkout checks payment authority before creation of a payment record, before creating/reopening a Stripe URL and after binding a newly created session. Unpaid cancellation checks management authority before expiring an external session and again before its database mutation.

Database locks are not held across Stripe. Revocation cannot atomically cancel an external session already issued or a call already in flight. A session created during revocation remains bound for owner cancellation or payment reconciliation, but its URL is withheld from the revoked actor. Existing received-payment reconciliation remains independent of staff grant state.

## Validation

Local backend TypeScript and 231 focused booking/purchase/payment tests passed before the final external-cancellation recheck. Full final-commit CI results are recorded on PR #1061.

Thirteen new real-PostgreSQL cases exercise:
- Auction and accepted-offer identity through staff quotation, hold, booking, retry and synthetic sandbox checkout.
- Personal/employer/independent-business isolation; default-off execution switch.
- Booking-only grants without payment authority; customer/provider separation.
- Revocation during routing, between hold and booking, during provider readiness, during Stripe creation/retrieval, and before external expiration.
- Owner recovery without a duplicate personal job; retained payment-session binding and append-only actor evidence.
- A real blocked concurrent owner update while the membership transaction holds authority, followed by rejection after revocation commits.

These are direct service/database tests with request-scoped identity context and synthetic Stripe/routes. Existing HTTP authentication tests remain in the suite; this is not a new authenticated normal-app or real Stripe end-to-end claim. The new action table joins synthetic database backup/restore row-checksum and RLS verification.

## Remaining acceptance and release

Native workspace selection/propagation, complete customer job-page/history access, completion/dispute/reschedule/chat/review actions and full authenticated application continuity still need integration and acceptance. Keep staff execution off until that entire path is ready. No new emulator/visual claim is made.

No main merge, production deployment/migration, store release or live booking/payment activation. Weighted acceptance stays 55.21%; #1054 stays 1/4 inventory only, with no partial compound credit.
