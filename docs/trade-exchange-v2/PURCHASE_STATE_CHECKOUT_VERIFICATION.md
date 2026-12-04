# Purchase-state checks after booking — 4 December 2026

Continues draft PR #1061 from fb8b9d70a7f9588924ac1321e9dd7fae596b6147.

## Change

Purchase eligibility was checked at booking conversion but not again when a provider confirmed or a customer requested Checkout. A purchase could therefore change after a valid booking and still receive a new payment link.

The persisted job now supplies the canonical buyer, source auction/offer and exactly one stored listing. Provider confirmation and first payment creation recheck that purchase. Checkout checks again before returning an existing open session, before creating/replacing a session, and after binding a newly created session. This catches purchase changes during network calls without holding a database transaction across Stripe.

Standalone and historical unlinked jobs retain their existing lifecycle. Missing/ambiguous linked vehicles and inconsistent mixed purchase sources fail closed. These checks do not grant delegated access.

## Money and recovery boundary

Already completed paid sessions still reconcile through the existing verified receipt path. Invalidated purchase state does not erase payment evidence, refund funds, cancel a booking automatically or release capacity while payment is uncertain. Existing booking reads and safe cancellation remain available.

A checkout URL already issued to a browser can exist at Stripe until the established cancellation or expiry process closes it. This change prevents issuing/reopening a link based on currently invalid purchase state; it does not claim atomic coordination between purchase changes and an external payment network. A session created during a purchase change is retained for reconciliation/cancellation rather than forgotten.

## Validation

Seven new helper cases cover standalone isolation, missing/null/multiple stored vehicles, canonical ownership, mixed sources and database failure. Eleven new PostgreSQL cases cover auction/offer confirmation and first payment, unchanged purchases, open/expired sessions, lost responses, already received funds and a purchase changing during session creation.

Final exact-commit test/build/security results are recorded on PR #1061. PostgreSQL runs only against the disposable CI database and uses synthetic Stripe responses; it is not a new real Stripe or authenticated native proof.

## Owner decision

On 4 December the director selected **Owner grants access explicitly** for dealership service purchases. Admin, Sales Agent and Finance Manager roles receive no automatic booking/payment authority. Separate owner-controlled management and payment grants must default off. Provider-team permissions and auction-fee permissions cannot substitute for those grants.

Implementation must preserve the canonical purchasing business across quotations, holds, jobs, payment, cancellation, completion, chat/reviews and audit attribution, with revocation checked at mutation boundaries and no personal copy of a business job. This decision is recorded, but delegated customer execution is still disabled until that complete path is implemented and verified.

No production deployment, migration, store release, merge or live payment activation. Weighted acceptance remains 55.21%; no partial compound credit.
