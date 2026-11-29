# Unused signup retention

The owner requested automatic expiry of unverified, abandoned signups on 29 November 2026.

## Policy

- Remove unused email/password signups after 30 days, checked daily at 03:30 UTC in batches of at most 250.
- Existing signups receive 30 days from the database policy activation timestamp. Applying the migration again does not restart this grace period.
- Expiry is measured from the later of signup creation and initial policy activation. Resending email does not indefinitely postpone expiry.
- Preserve confirmed email/phone identities, any previous sign-in/session, social identities, invitations, banned/deleted accounts, administrative identities, all local application profiles (including a matching email under another id), and owned Storage objects.
- Expired signups can register again. No addresses are guessed or corrected, no accounts are automatically verified, and identity/KYC records are not changed.

## Why the old job missed these signups

The previous seven-day job started from `public.users`. Unconfirmed signups generally have no application profile, so it did not find them. The new job starts from Auth identities and deliberately preserves existing profiles and their related business history.

## Implementation and deployment

Apply `backend/prisma/manual-migrations/20261129_unverified_signup_retention.sql` before deploying the worker. It creates a private policy and short-lived claims, with RLS enabled and no public/API execution privileges. The migration deletes no accounts; the initial grace period prevents immediate cleanup.

The worker checks Auth, exclusively claims an eligible row, then calls Supabase Admin `deleteUser(id, false)`. A private BEFORE DELETE trigger rechecks the locked latest record and database policy. If a customer verifies while deletion waits, the deletion is rejected. Claims are released by token, cascade away after successful deletion, and can be reclaimed after five minutes if the worker crashes. Ordinary customer-requested account deletion has no claim and retains its existing behavior.

Missing credentials or database policy fail closed. Logs record coarse counts without emails or verification tokens. `cleanup(true)` is a read-only production check. The deployment workflow checks the actual deployed policy and cron metadata.

To pause cleanup, an authorized database administrator can set `carmazium_maintenance.signup_retention_policy.enabled` to false. Never shorten the grace period or backdate activation in production.

## Validation

Unit coverage checks dry-run behavior, fresh verification, lost claims, guarded deletion failures and missing prerequisites. Disposable PostgreSQL coverage checks rollout grace, account age, protected account states, profiles, Storage, sessions, social identities, exclusive claims, re-registration, public access denial and verification committing while deletion waits. No real customer identity is deleted during release validation.

Website signup/onboarding/recovery notices, future verification emails and support knowledge explain the policy. No native app binary or store submission changes are included.
