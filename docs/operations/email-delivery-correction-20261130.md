# Email delivery correction

Tracks #1034. Customer addresses, financial figures and runtime credentials belong only in private evidence.

## Cause and behavior

SMTP acceptance was reported as delivery and asynchronous Gmail delivery-status reports did not affect later sends. Verification resend limits were per request/IP, allowing repeated attempts across clients. A public resend could also generate a magic link without first checking that an unconfirmed account existed.

The shared backend now records hashed-recipient submission receipts, matches authenticated Gmail delivery reports to those exact messages and recipients, and blocks known invalid destinations. Temporary failures receive a six-hour hold; sender authorisation failures receive a 24-hour hold and are never labelled invalid accounts. Replaying the same report does not extend a hold. No user, permission, consent or financial record is deleted or marked verified.

Verification attempts are limited atomically to one per ten minutes and three per 24-hour window across machines and clients. Unknown, already verified, suppressed and rate-limited addresses receive the same generic response. Existing verification links are not regenerated for blocked requests. External callback origins are replaced with the configured application callback.

Gmail is polled read-only over TLS every five minutes using existing sending credentials, without changing inbox flags, moving mail or adding infrastructure. Only matched, authenticated MIME delivery reports are acted on. Bodies and verification links are not persisted. Hashes are pseudonymous identifiers, not anonymous data. Submission fingerprints expire after 90 days; idle resend counters after 30 days. Durable invalid-recipient suppression remains until a separately evidenced support recovery. Recovery must verify ownership of a new destination; never guess a replacement email or remove Apple privacy choices.

The monitor has a cross-instance lease, bounded messages, source size and execution time. A failed or stale monitor and sender failures appear in administrative health alerts and the protected commercial dashboard. Ambiguous SMTP timeouts do not trigger fallback duplicates. Accepted submission remains accepted even if receipt recording fails.

## Accounting classification

The commercial report separates explicitly confirmed owner-related bidders and waived commissions from other accounts. Existing fee grants and zero-value receipts remain unchanged. Other accounts are not automatically independently verified businesses. Waivers do not erase third-party costs or establish profit.

## Rollout and evidence

Apply `backend/prisma/manual-migrations/20261130_email_delivery_controls.sql` before deploying the backend. Tables enable RLS with no browser grants. Existing application operation is unchanged until the new backend uses them. Rollback the application if necessary while retaining the audit/suppression data.

Validation: focused MIME/classification/transport/authentication tests, real PostgreSQL concurrency and suppression tests, full backend regression suite, typecheck/build, dependency and runtime security gates. The existing paid-model gate may exempt only the exact reviewed non-AI source hashes; no AI prompt, tool, knowledge or runtime setting is changed and paid evaluations remain disabled without separate spending authorisation.

Production verification must record deployment revision, health, inaccessible anonymous admin endpoint, table RLS, the actual monitor result and a real matched delivery report. Passing a synthetic MIME test does not prove Apple relay configuration or inbox delivery. Resend asynchronous webhook ingestion and an authenticated self-service email correction UI remain separate requirements; this change covers Gmail and definite synchronous transport errors.

References for reviewed library APIs: https://imapflow.com/docs/api/imapflow-client/ and https://nodemailer.com/extras/mailparser . No new paid service is used.
