# Customer staff service chat — verification checkpoint

Date: 5 December 2026. Branch: `feat/tradexchange-direct-bookings`; draft PR #1061. Continues the workspace isolation checkpoint `db28103e45d17b5d0b04f2412c413d7ec0057d68`.

## Behaviour

Explicit owner BOOK permission now authorizes customer-side service conversation access in the selected employer workspace, under the existing separate default-off staff execution flag. Personal scope, another business, staff roles and provider permissions do not confer customer authority. Payment permission is not required just to chat.

The room retains the canonical business customer and provider. Staff messages retain the actual staff sender, with immutable private action history recording the business, membership and grant revision. No account, profile, reputation or conversation is duplicated. Idempotent retries return the original message.

Room listing, history, live room membership, presence, sends, attachment tickets, attachment reads and read receipts check customer scope. Mutations recheck owner grants inside the transaction and lock membership before job and room rows. Reads and signed-ticket responses recheck after asynchronous work. Removal, revocation and the execution flag block further staff access. Already issued signed URLs are not retroactively revoked; their existing expiry still applies.

Customer/provider side metadata comes from canonical identity plus immutable message audit history, not the staff member's current role. History and unread classification therefore survive membership removal and flag changes. A customer teammate opening a conversation marks provider messages read, not their team's outgoing messages. Web/native typing and receipts respect the same distinction.

If a job's assigned provider no longer matches the existing room, the conversation fails closed without replacing participants or exposing its transcript to the replacement provider. If an assignment is cleared, the customer retains historical access but cannot send.

## Migration and release boundary

Prepared migration `20261205010000_service_customer_chat_actions` extends the existing append-only action vocabulary with chat open/send/read and adds a partial message lookup index. It preserves existing rows, RLS and immutable history. Apply it before any future staff execution activation. It has not been applied to production.

`TRADEXCHANGE_STAFF_PURCHASES_ENABLED` remains false; owner controls still return `delegationActive:false`. No production deployment, booking/payment activation, main merge or store release is part of this checkpoint.

## Validation

- Backend, web and native TypeScript checks passed, including the final backend implementation recheck.
- 62 focused backend chat authorization/workspace tests passed.
- 22 web/native socket and service receipt tests passed.
- All 16 disposable PostgreSQL scenarios passed on `fa79eab9e`, using real permission resolution, transactions, messages and audit history. Notifications, content checks and storage signing are synthetic; no Stripe or live storage calls. The final lock-contention regression additionally requires PostgreSQL `pg_stat_activity` to show a waiting membership lock before committing revocation.
- The new PostgreSQL suite runs after existing migration rehearsal suites, before backup/restore, to verify the final action vocabulary without downgrading it midway.
- Backend: 3,065 passed / 368 separately gated cases skipped. Disposable PostgreSQL: 328 existing cases plus 16 new chat cases passed / 12 external cases skipped. All 13 checked marketplace/permission/audit tables restored with matching rows, checksums and RLS. These results are from [the implementation CI](https://github.com/carmaziums/carmazium/actions/runs/47456329979); final-head workflow status is recorded in PR #1061 and #1054. Counts overlap with the focused suites.
- Initial database setup failed because PostgreSQL relation identifiers needed a text cast for Prisma. The corrected setup and all 16 cases passed; no production database was involved.

## Remaining acceptance

No percentage credit is claimed for the incomplete compound staff journey. Overall verified acceptance remains **55.21%**, with **44.79% remaining**, and #1054 remains **1/4**.

Authenticated web/Android owner-grant → staff booking/payment → lifecycle → shared-chat continuity is still unverified as a complete journey. Live delivery to a staff socket connected before a newly created room may require opening that room/reconnecting, as with existing provider staff; do not claim automatic new-room subscription for all staff. Commercial, activation and release gates remain open.
