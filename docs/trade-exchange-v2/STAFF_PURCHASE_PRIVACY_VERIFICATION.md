# Purchase workspace privacy — 5 December 2026

Implementation `ca359f6fc`, with compatibility assertions continued in the same draft PR #1061. Staff execution remains default off; owner-grant controls still return `delegationActive:false`.

## Corrected authority

A dealership owner can also buy services personally. The customer's account ID alone therefore cannot authorize staff access to a purchase.

The server now stamps `details.purchaseWorkspace` into the existing immutable quotation. It is derived from authenticated request scope, not accepted from the quote body. A booking inherits that provenance through its existing hold and quotation relations. No new profile, rating, identity, table or backfill is introduced.

Delegated staff must satisfy both the current explicit BOOK/PAY grant and the purchase's recorded business scope. Personal and old unclassified quotations, holds, bookings and legacy jobs remain owner-only. The owner keeps historical access, including old unscoped clients. Owners can create a new business-scoped quotation for their team; granting a staff role or permission does not retroactively share personal history.

The restriction covers quotation availability/reservation/cancellation/conversion, job list/detail, booking/payment actions, completion codes, confirmation, disputes, private evidence, reviews and customer chat. Customer chat listing, subscription eligibility, presence, room/history/read/send checks use the same job restriction. Existing provider permissions remain separate. Immutable quote history prevents reassigning an old purchase by modifying JSON.

## Verification

- Backend TypeScript and 113 focused existing unit cases passed locally.
- Real PostgreSQL tests create both Personal and business quotations through the actual catalogue service. Staff cannot reserve, cancel or convert Personal holds; the owner can. Business quotes retain authorized staff access. Direct mutation of recorded scope is rejected by the existing append-only trigger.
- Staff cannot discover or act on a Personal booking through job, payment, evidence, completion or review APIs. Rejected attempts create no payment or checkout.
- Customer-chat fixtures now carry business provenance. Two additional database cases protect Personal and unclassified legacy rooms against staff lists, subscriptions, reads, sends and receipts, while retaining the owner's transcript and actual authors.
- Existing positive staff lifecycle fixtures were corrected to create the quotation in a selected business workspace. They no longer assume every owner purchase belongs to the business.
- One old provider-denial assertion initially expected a later 404; the new earlier privacy check returns 403. The assertion now tests that denial without weakening authorization.
- CI results are recorded in the companion history/compatibility report and PR.

These are real database/HTTP and synthetic external-service tests. They do not establish authenticated normal-app staff purchase, real Stripe, private-storage or full cross-market acceptance. The separate selected-vehicle purchase-context authority and connected-staff new-room subscription follow-up remain open.

No production migration/deployment, main merge, store submission or live booking/payment activation.
