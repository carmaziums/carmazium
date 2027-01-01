# Trustpilot website and automatic invitation integration

## Behavior

The website can link visitors to CarMazium's public Trustpilot profile without claiming a rating. The backend sends a separate minimal Automatic Feedback Service (AFS) trigger for eligible future seller listing-publication experiences. It never BCCs customer correspondence, attachments, verification messages, payment details or vehicle information.

Publication capture runs inside the same transaction as normal admin approval, one-time free retail publication, explicit draft-to-auction publication/relisting, and admin-assisted direct publication for a customer. Eligibility concerns the listing owner, not the administrator performing the action. The listing ID is the unique outbox key, so subsequent approval/relisting cannot create a second trigger for that listing. Capture is disabled until the integration is explicitly configured; there is no historical scan or backfill.

The trigger contains only `recipientEmail`, `recipientName` and `referenceId` in an `application/json+trustpilot` script. The reference is `carmazium-listing-<listingId>`. The JSON serializer escapes script terminators. Trustpilot's account invitation delay, template and repeat-frequency controls remain authoritative; the intended account settings are a one-week delay and one-month repeat limit.

Only a verified, non-deleted customer with email notifications enabled is eligible. Administrator accounts, CarMazium/Pulse Cars domains and their configured owner accounts are excluded. Reserved synthetic domains are excluded; additional known fixture addresses/IDs can be excluded by configuration. No selection depends on sale success, rating, satisfaction or incentive payment. The worker rechecks the customer, current ownership/deletion, preferences and customer-email delivery suppression before exporting the minimal data.

## Runtime configuration

| Variable | Meaning |
| --- | --- |
| `TRUSTPILOT_AFS_ENABLED` | Must be exactly `true`; absent/other values disable capture and processing. |
| `TRUSTPILOT_AFS_EMAIL` | Private AFS routing address copied from the authenticated Trustpilot account. Only the official `@invite.trustpilot.com` domain is accepted. Store as a runtime secret; never commit or print its value. |
| `TRUSTPILOT_EXCLUDED_EMAILS` | Optional comma-separated exact email addresses for additional internal/synthetic accounts. Matching ignores case/outer whitespace. |
| `TRUSTPILOT_EXCLUDED_USER_IDS` | Optional comma-separated exact user IDs for additional internal/synthetic accounts. |

The existing `EMAIL_PROVIDER`, Gmail/Resend credentials and `EMAIL_FROM` remain the sending configuration. Private integration destinations and transport error details are redacted from failure logs. No invitation is created merely by adding configuration.

## Additive migration and release order

1. Keep `TRUSTPILOT_AFS_ENABLED` absent or `false`.
2. Review `backend/prisma/manual-migrations/20261231_trustpilot_listing_invitations.sql` and apply that exact additive SQL through the approved database administration connection with stop-on-error enabled. It uses one transaction, a 5-second lock timeout and a 30-second statement timeout. It creates no customer/event rows and modifies no existing customer records.
3. Verify the runtime database role can use the new table. The migration enables RLS and revokes public, anonymous and authenticated-client access. The backend must run as the table owner, an existing RLS-bypassing backend role, or an explicitly authorized backend role with appropriate table grants and a restricted backend policy. Do not grant frontend roles access or disable RLS to resolve a privilege problem.
4. Complete the existing release checks, including any model-evaluation spending authorization and evaluation required by the unchanged backend workflow. Deploy the candidate only through the approved release process.
5. Install the private route through the existing secret-management mechanism and configure any additional known fixture exclusions. Verify the intended Trustpilot delay/template/frequency settings, then enable the switch for future publications.
6. Observe a genuine eligible publication and confirm the reference in Trustpilot invitation status. A provider receipt proves SMTP/API acceptance; it does not prove Trustpilot parsed, scheduled, delivered or received a review.

Do not run `prisma db push` against production. This backend intentionally has no automatic schema reconciliation because its production migration history includes backend-only manual tables. The new outbox follows the existing email-delivery-controls pattern and is accessed through parameterized SQL. The exact migration must precede activation: if capture is enabled without its table/permissions, the publication transaction fails rather than silently losing the event.

Read-only preflight examples, using the actual runtime connection:

```sql
SELECT current_user, rolsuper, rolbypassrls
FROM pg_roles WHERE rolname = current_user;
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('users', 'listings') AND column_name = 'id';
SELECT c.relowner::regrole AS owner, c.relrowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'trustpilot_listing_invitations';
SELECT has_table_privilege(current_user, 'public.trustpilot_listing_invitations', 'SELECT') AS can_read,
       has_table_privilege(current_user, 'public.trustpilot_listing_invitations', 'INSERT') AS can_capture,
       has_table_privilege(current_user, 'public.trustpilot_listing_invitations', 'UPDATE') AS can_claim;
```

Source schema IDs are `text`; verify that production matches before applying the foreign keys. Table privileges alone do not prove RLS authorization, so confirm the runtime role relationship/policy as well.

## Delivery and reconciliation

The minute worker atomically claims up to ten `PENDING` rows with `FOR UPDATE SKIP LOCKED` before making any provider call. A process crash may therefore leave a `CLAIMED` row even if nothing was sent. This deliberate tradeoff avoids duplicate invitations when acceptance is uncertain.

| State | Meaning |
| --- | --- |
| `PENDING` | A future publication was captured while enabled; no worker has claimed it. |
| `CLAIMED` | Claim committed before SMTP; do not automatically reclaim or replay. |
| `SUBMITTED` | Provider returned a nonempty message ID. Trustpilot scheduling still needs independent verification. |
| `SKIPPED` | Recipient, ownership/deletion, email preference or delivery-suppression check prevented export. |
| `UNCONFIRMED` | Provider acceptance or outcome recording is uncertain. No automatic replay. |

Private integration sends cannot fall back after timeout, connection closure/reset, unknown failures or a missing provider receipt. A fallback is allowed only after an authentication rejection or a definitively unconfigured transport. A receipt-write failure never repeats an accepted submission.

Monitor counts without exposing email addresses or the private route:

```sql
SELECT state, count(*) AS events, min("createdAt") AS oldest
FROM public.trustpilot_listing_invitations GROUP BY state ORDER BY state;
SELECT "listingId", "claimedAt", reason, "submissionId"
FROM public.trustpilot_listing_invitations
WHERE state = 'UNCONFIRMED'
   OR (state = 'CLAIMED' AND "claimedAt" < now() - interval '15 minutes')
ORDER BY "claimedAt" LIMIT 50;
```

For an uncertain row, reconcile its stable reference and provider receipt against Trustpilot/provider records before considering any manual corrective action. Do not reset all claimed/uncertain rows to pending. No customer email address, name, message body or AFS destination is stored in the outbox; its internal user/listing identifiers remain backend-only data. Account/listing hard deletion cascades to its outbox record.

To pause or roll back behavior, set `TRUSTPILOT_AFS_ENABLED=false`; retain the table and audit records. New publications during the disabled period are not captured or later backfilled. Previously captured `PENDING` events remain pending and resume if the switch is re-enabled. If those should also be cancelled, review them explicitly rather than silently changing their state.

## Verification

Local provider calls in the focused unit tests are mocked; they send no email:

```text
npm --prefix backend test -- --runInBand src/email/trustpilot-invitations.spec.ts src/email/email-delivery.spec.ts src/admin/admin.service.spec.ts src/admin/admin-free-retail.spec.ts src/admin/admin-draft-auction-relist.spec.ts src/listings/listings.service.spec.ts
npm --prefix backend run build
```

`backend/src/email/email-delivery.integration.spec.ts` includes real PostgreSQL tests for publication rollback, concurrent unique capture, and two independent workers claiming/submitting only once. It already belongs to the existing backend workflow's disposable PostgreSQL job. These tests run only with `TRADE_POSTGRES_TEST=1` and refuse a database other than `127.0.0.1:5432/carmazium_damage_qa`. All providers remain mocked. Do not interpret skipped database tests as concurrency verification.

Existing website checks remain in `scripts/test-seo-trust-reviews.test.mjs`. No paid evaluations, production database migration, activation, live emails or deployment are part of the local implementation checks.

Local validation on 31 December 2026: nine focused suites passed (288 tests, native exit 0). The nine guarded PostgreSQL tests, including the four new Trustpilot cases, were skipped because the laptop has no disposable PostgreSQL/Docker runtime. Prisma generation, the backend build/final Nest compilation, the full backend TypeScript check (`tsc --noEmit --incremental false -p tsconfig.build.json`) and `git diff --check` passed. This is local validation, not proof of a deployed or activated integration.
