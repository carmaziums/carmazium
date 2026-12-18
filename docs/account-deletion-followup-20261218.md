# Account deletion follow-up — 18 December 2026

## Scope and status

This is a source audit of `3e02dcac71e2e66c828e8cf67de7ed6cab655500` and the current iOS correction branch. It is not confirmation that the reviewed iOS build or deployed backend contains every implementation below. No production account was deleted, no database migration was applied, and no Apple provider token was revoked during this audit.

The iOS correction makes **Settings → Delete account** visible, reuses the typed `DELETE` confirmation, requires the API's explicit `{ success: true }`, and displays a completion alert. This improves discovery and feedback. It does not resolve the backend follow-ups below or establish complete privacy compliance.

## Existing implementation

- `backend/src/users/users.controller.ts`, `deleteMe`: authenticated `DELETE /users/me`; validates the confirmation, calls `UsersService.deleteAccount`, destroys the current session and returns `{ success: true }`.
- `backend/src/users/users.service.ts`, `deleteAccount`: blocks deletion during the user's live auction or active bid on a live auction; removes owned storage/KYC media, removes the Supabase Auth identity, then erases or pseudonymises application records in a Prisma transaction. Some transaction, payment, bid, sale, dispute and Stripe references remain.
- The same service preserves sold-vehicle damage evidence under `retained-evidence/` and repoints snapshot references before erasing the seller's originals. Retained material needs a documented purpose and retention period; its existence alone does not prove that every retained field is necessary.
- `backend/prisma/manual-migrations/20260925_account_deletion_auth_trigger_safety.sql` defines an `auth.users` deletion trigger that pseudonymises core `public.users` fields. **Whether this manual migration is deployed is unverified.** Its own comments leave wider Storage/KYC/transient cleanup to the application.

## 1. Authored message text is retained more broadly than the description

**Evidence:** In `UsersService.deleteAccount`, `tx.message.updateMany` selects every message with `senderId: userId` and clears attachment fields only. It does not change `content` or select only transaction/safety conversations. The adjacent comment and returned `retainedRecordClasses` describe transactional chat, but the implementation also retains other authored chat text.

**Minimal follow-up:** Define explicit evidence relations and holds, then erase or tombstone the deleting user's text outside those relations. Use actual sale, service-job, dispute and moderation/report relationships; a broad chat-context label is insufficient. Preserve other participants' records and referenced evidence without indiscriminately deleting shared rooms.

`backend/prisma/schema.prisma` shows `ChatRoom` links to listings, service jobs, dispute rooms and reports; `ChatReport.messageContent` stores a separate text snapshot. Review copied report text, support notes and derived replies when determining the erasure boundary. Do not describe all retained chat as transactional until selection and cleanup enforce that claim.

**Validation needed:** Ordinary unheld chat text is erased; held evidence survives; deleting one user does not erase another participant's messages; copied text follows the same documented retention rule.

## 2. Cleanup needs durable recovery after irreversible phases

**Evidence:** `deleteAccount` erases storage and calls `deleteSupabaseIdentity` before its broader Prisma transaction. It rejects a user whose `deletedAt` is already set. No durable erasure-request model, phase checkpoint or recovery worker was found in the users/tasks/schema paths inspected.

If Auth deletion succeeds and the application transaction fails, the normal authenticated endpoint may no longer provide a retry path. The manual trigger can protect core account fields if installed, but it cannot finish the wider cleanup. This is not a claim that core PII is wholly unprotected.

**Minimal follow-up:** Persist a minimal deletion request before irreversible work; make Storage, Auth and database phases idempotent; checkpoint progress and failures; allow a privileged worker to resume independently of user authentication or `deletedAt`; retain retries until all required cleanup completes. Confirm the deployed trigger definition read-only before relying on it.

`UsersController.deleteMe` also rejects when session destruction fails after the service has already completed erasure. Separate account-erasure outcome from local/session cleanup outcome, so a retry message does not imply that an already completed erasure failed.

**Validation needed:** Inject failures after Auth removal and during database cleanup, restart the worker, and verify completion without reauthentication. Cover already-missing Auth identities, already-erased storage and response/session-cleanup failures. Existing `users.service.deletion.spec.ts` covers storage/Auth failures and damage-evidence handling; that does not establish durable post-Auth recovery.

## 3. Apple provider authorisation is not automatically revoked by this patch

**Evidence:** The audited backend calls Supabase `auth.admin.deleteUser`. Repository searches did not find an Apple `appleid.apple.com` revocation request or stored `provider_refresh_token`. Local logout and removal of the Supabase identity are not evidence that Apple authorisation was revoked.

[Apple TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple) describes secure server handling of Apple credentials for revocation and a manual-revocation fallback when credentials are unavailable. Implement and validate the supported server token lifecycle for new Apple accounts. Do not put provider secrets into UI logs or general client persistence.

For existing accounts without a usable token, deletion must still complete. The iOS completion alert provides optional instructions to remove CarMazium under **iPhone Settings → your name → Sign in with Apple → CarMazium → Delete**, following [Apple's support instructions](https://support.apple.com/en-gb/102571). It does not require this step before deleting the CarMazium account or claim automatic revocation.

## Release evidence still required

Use a disposable account on a physical iPhone to record sign-in, the visible deletion entry, typed confirmation and the completed deletion alert. Verify the account can no longer authenticate, and inspect the account's backend erasure result with appropriate test fixtures. Production trigger application, retention rules, recovery behaviour and Apple revocation remain separate verification items; the recording alone cannot prove them.
