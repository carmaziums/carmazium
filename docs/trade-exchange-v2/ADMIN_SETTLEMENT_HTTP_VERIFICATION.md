# Administrator settlement HTTP recovery — 5 December 2026

The administrator job page previously kept its pre-attempt payment and operation details after a settlement request failed. A successful external action followed by a lost response could therefore leave the screen hiding its newly created reconciliation operation until a manual reload. The original committed page reproduced the missing follow-up GET in one focused failing runtime regression.

The page now refreshes canonical job details after a settlement error while retaining the original error. If refreshing also fails, it marks the information stale and disables settlement/evidence actions until an explicit read succeeds. An explicit refresh performs only a GET. A successful settlement followed by a failed refresh is also treated as stale; it does not encourage another payment action. Concurrent clicks and callbacks from an old job, account, sign-out or unmounted page cannot repeat the operation or overwrite the current view. The header clearly states that settlement actions change payments.

## New boundaries verified

The new backend suite uses actual loopback Nest HTTP controllers, SessionAuthGuard, RolesGuard, AuthService session lookup, validation, throttling, ServiceOperationsService, ServicesService, real PostgreSQL and NotificationsService persistence. Payment webhook requests pass through the actual PaymentsController and PaymentsService signature verification.

Only the external identity-provider response, Stripe financial API objects and email/socket/push delivery are synthetic. The test pins a synthetic identity-provider URL/key, prohibits fetch and restores process environment afterward. Customer/provider sessions exercise real database lookup; the administrator deliberately starts with a cached session so current role/account checks can be tested. This is not a real Supabase sign-in or a Stripe-origin webhook-delivery claim.

| HTTP case | Verified result |
| --- | --- |
| Missing session, non-admin participant, cookie-only admin mutation, wrong bearer identity | 401/403; no settlement operation or money action |
| Cached administrator demoted, locked or deleted in PostgreSQL | Current authority denied before settlement |
| Identity-provider unavailability | Retryable 503; no operation or money action |
| Invalid outcome, fractional/nonpositive refund, forged actor field, excessive note | Actual DTO rejects before a financial operation |
| Customer dispute → partial post-transfer refund with lost reversal response | HTTP 500; detail GET shows the held claim and REQUIRES_RECONCILIATION operation with the actual administrator |
| Signed canonical reversal delivery → recovery → authenticated admin retry | One refund, one original reversal, one completed operation and one resolution note; original agreed amounts retained |
| Replayed/tampered signed event | Harmless valid replay; altered bytes rejected with 400 |
| Late failed refund and failed notification write | Review commits; actual webhook returns 500 so delivery can retry |
| Later canonical status and repeated webhook | Sticky review retained, one durable admin alert and one mocked delivery; another refund resolution rejected |
| Existing settlement throttle | Five authorized requests accepted, sixth rejected with 429; only one refund |

The API's existing successful webhook status is HTTP 201, a 2xx acknowledgment. No production API behavior was changed by these backend tests.

## Results and source

- 13 new HTTP/PostgreSQL tests passed: runner 41248, exit 0, Jest 11.891 seconds.
- 16 new administrator-page runtime tests passed through the actual page, serviceOperationsApi, apiClient and fetchWithRetry, with an explicit controlled fetch/token boundary.
- Backend and web TypeScript checks passed. Final page wording/color-only adjustments were covered by runtime/diff checks and did not change types.
- Ordinary execution without TRADE_POSTGRES_TEST skips the 13 PostgreSQL cases.
- Independent review checked the actual guard, DTO, durable-operation, signature, notification, environment and local-database boundaries.

Files: [HTTP suite](../../backend/src/services/service-settlement.http.integration.spec.ts), [administrator page](../../src/app/dashboard/admin/services/jobs/[id]/page.tsx), [page runtime suite](../../carmazium%20app/carmazium%20app/scripts/test-admin-service-settlement-review.test.mjs).

## Isolation and limits

The exact owned database was `carmazium_damage_qa_settlement_http_20261205`, initially empty and schema-only, then synchronized with the current Prisma schema and the existing manual audit/private-case prerequisites. No schema or data was changed in the retained source QA database. The fixture uses ephemeral loopback listeners; each Nest application closes after its case. Cleanup and final source hashes are in [the evidence ledger](evidence/admin-settlement-http-local.json).

No existing authorized account was changed or elevated. No real credential was supplied, external identity request made, Stripe object created, bank payout attempted, or live/production configuration changed. The active normal-app host, its database, Metro, authentication sessions and installed binary were not touched. Previous payment/refund verification remains separate evidence.

Actual signed-in administrator browser-to-backend acceptance, external notification delivery, complete native/payment continuity, real delayed Stripe refund failure, commercial/cancellation policy and the full payment/release acceptance gates remain open. These tests do not approve refund eligibility or close a compound acceptance criterion. The administrator client outcome type still omits PARTIAL_REFUND and its operation label is generic; those small pre-existing typing/presentation gaps are recorded rather than hidden by this recovery claim.

## Administrator presentation follow-up after checkpoint c1c6505e23aa

The operation response type now includes PARTIAL_REFUND. History cards distinguish provider release, full customer refund and partial customer refund; an unknown outcome has a neutral unavailable label. Settlement decision notes are checked before the amount prompt, confirmation or POST, using the backend validator's 1,000-character counting (including surrogate/presentation pairs). Rejected text remains in the current job/account view for correction and is not silently truncated. The separate case-note field and endpoint retain their 4,000-character allowance.

Four actual-page regressions failed before this change (19 passed, process 33272). The expanded suite then passed **24/24** (process 2816); web TypeScript, diff checks and 12 direct boundary comparisons against the installed backend MaxLength validator passed (process 17344). The native serviceOperationsApi is a separate provider-document/operating-base client with no administrator settlement type, so no generated mirror changed.

This follow-up changes src/lib/serviceOperationsApi.ts, the administrator job page and its existing runtime test. The earlier three-file hash ledger records the original checkpoint, not these later source revisions. No backend payment action, case-note contract, external identity request, Stripe operation or runtime host was changed.
