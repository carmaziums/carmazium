# Account deletion recovery candidate — 18 December 2026

## Status and scope

Prepared in an isolated worktree from `af3435679bdb31464b06dd4d7e3a318a80bb313d` for review. The migration is staged source only: it has not been applied to production, and no customer account has been deleted or notified. No production deployment, policy change, customer notice or external message is part of this work.

This correction addresses interrupted erasure after sign-in removal and misleading failure responses after successful erasure. It preserves the current live-auction exclusions, sold-vehicle damage-evidence handling, database erasure selections, chat retention and other legal-retention choices. It does not implement Apple provider-token revocation or settle the separate retention findings in `account-deletion-followup-20261218.md`.

## Recovery protocol

An authenticated, typed `DELETE` confirmation still checks the current account and existing live-auction/bid exclusions. Before any file is removed, the backend creates one private `account_deletion_requests` row per account. The record contains only the pseudonymous account ID, phase, timestamps, attempt count, lease token and a finite failure-phase code. It has no Auth foreign key, credentials, email address, copied profile, provider error text or file manifest. Auth removal and its trigger therefore cannot cascade away retry authority.

| Durable phase | Work and checkpoint |
|---|---|
| `STORAGE` | Rediscover owned and service-uploaded files; retain the existing sold-damage evidence first; remove account files. Commit `AUTH` before calling Auth deletion. |
| `AUTH` | On recovery, check whether the sign-in identity still exists. If it exists, refetch file references and sweep files again immediately before Auth removal; recheck live-auction/bid safeguards. If it is already absent, the durable Storage checkpoint permits advancement despite fields already cleared by the Auth trigger. Commit `DATABASE`. |
| `DATABASE` | Acquire a token-fenced row lock and run the existing application erasure transaction. Commit `COMPLETED` in that same transaction. No user authentication or new undeleted-account test is required for an already-authorised request. |
| `COMPLETED` | Repeated processing returns the recorded result without replaying Storage, Auth or application erasure. |

The endpoint and server worker share an atomic database claim. A random claim token fences phase writes, releases and the final transaction; a stale worker cannot commit cleanup for a newer claim. A crashed claim becomes eligible after its 15-minute lease. Database phase work holds the request row lock through its transaction. External Storage/Auth operations can be replayed and are treated as idempotent; missing Auth identities count as already removed.

The cron worker is registered in the existing Tasks module. It scans at most five due requests each minute, processes them sequentially and relies on the shared claim for multi-instance exclusion. Each Storage/Auth HTTP request has a 30-second deadline so an unavailable provider does not leave its individual request waiting indefinitely. Failed requests use exponential retry delays capped at one hour. There is no permanent attempt-limit discard, including when Auth is already gone. A database outage while recording failure leaves the durable phase and expiring lease available for later recovery. The worker exposes no HTTP retry endpoint.

The API returns `{ success: true }` only after the database cleanup and completion marker commit. Pending work returns an explicit automatic-retry message. After committed erasure, a failed, throwing or stalled session-store cleanup cannot change that outcome into a deletion failure; the controller clears its current cached identity and attempts cookie cleanup, bounding the session callback wait at two seconds.

## Privilege and rollout boundaries

The additive migration creates one table and index, enables row-level security and removes public/anonymous/authenticated table privileges. The privileged backend database role owns enqueue/claim/processing access. There is no Auth-table trigger or Storage policy change in this migration. Deploy the reviewed migration before code that requires the new table; a missing table prevents new deletion work before irreversible actions.

Read-only production verification on 18 December confirmed the existing Auth-deletion pseudonymisation trigger is installed/enabled and restricted from direct client execution. No test deletion was performed. The recovery protocol deliberately tolerates that trigger setting `User.deletedAt` and clearing core profile fields before the application transaction resumes.

## Explicit residual write window

[Supabase documents that deleting a user does not immediately invalidate an already-issued JWT](https://supabase.com/docs/guides/auth/managing-user-data#deleting-users). The final pre-Auth sweep detects file references created while a prior deletion attempt was waiting, and the retry worker rechecks existing auction safeguards. Neither step is an atomic write barrier.

A previously authorised API request or direct Storage request can still create a file after the final sweep or after Auth removal while its token remains valid. In particular, a later profile-file reference could be cleared by the Auth trigger before a retry can discover it. This candidate does not guarantee removal of every future upload, instantly revoke every cached session, or prove complete privacy erasure. Blocking all such writes requires separate, reviewed session/token and write-policy changes. Detailed production policy observations are intentionally excluded from this public document.

## Validation

The candidate includes unit fault injection at request persistence, Storage checkpoint, post-Auth checkpoint, final database cleanup and completion write. A newly constructed service resumes the same persisted request with Auth absent and `User.deletedAt` already set. Tests also cover two claimants, stale claim fencing, already completed work, capped indefinite retries, later pre-Auth uploads, new live bids and final session cleanup failures.

Executed verification:

- Focused service/controller/worker run: **31 tests passed** across three suites.
- Real disposable PostgreSQL 17 run: **7 tests passed**. The exact migration was applied to the new journal table in a temporary loopback database after preparing the other application tables. This verified SQL constraints, revoked client privileges, RLS even under temporary client grants, 16 competing claim calls across two Prisma clients, lease reclamation, stale-token fencing, two competing database-phase workers and a real late transaction failure followed by fresh-worker recovery. The temporary database was stopped and removed.
- Full backend default run: **210 suites / 2,660 tests passed**; **22 suites / 157 tests skipped** because their separate integration opt-ins were not enabled in that run. The new PostgreSQL suite was executed separately as described above.
- Backend TypeScript check, Prisma client generation, knowledge-source fingerprint check and diff whitespace check passed.

The new PostgreSQL suite is skipped by default and requires `ACCOUNT_DELETION_POSTGRES_TEST=1` plus a loopback database named `carmazium_damage_qa` or `carmazium_deletion_recovery_qa`. The existing `integration-security` CI job now explicitly enables that flag and runs the spec against its existing disposable PostgreSQL service. Mocked tests alone are not evidence of PostgreSQL locking behavior; the separate executed run supplies that check. No production database is used by these tests.

The changed tracked schema is cited by MaziuM's `sell-caravan-campervan` guidance. Review confirmed this additive private model changes no listing/body types, vehicle fields, registration requirements, wizard behavior or associated facts. The existing `account-security-privacy` guidance still directs deletion requests to account controls/support subject to retention obligations; this candidate adds no new completion or privacy guarantee. The source fingerprint is refreshed after that review. Legal-retention facts are unchanged. No paid evaluation approval, exemption or deployment gate is changed; the existing disposable PostgreSQL job only gains this additional regression suite.
