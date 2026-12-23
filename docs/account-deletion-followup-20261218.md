# Account deletion follow-up — 18 December 2026

## Scope and status

This is a source audit of `3e02dcac71e2e66c828e8cf67de7ed6cab655500` and the current iOS correction branch. It is not confirmation that the reviewed iOS build or deployed backend contains every implementation below. No production account was deleted, no database migration was applied, and no Apple provider token was revoked during this audit.

The iOS correction makes **Settings → Delete account** visible, reuses the typed `DELETE` confirmation, requires the API's explicit `{ success: true }`, and displays a completion alert. This improves discovery and feedback. It does not resolve the backend follow-ups below or establish complete privacy compliance.

## Existing implementation

- `backend/src/users/users.controller.ts`, `deleteMe`: authenticated `DELETE /users/me`; validates the confirmation, calls `UsersService.deleteAccount`, destroys the current session and returns `{ success: true }`.
- `backend/src/users/users.service.ts`, `deleteAccount`: blocks deletion during the user's live auction or active bid on a live auction; removes owned storage/KYC media, removes the Supabase Auth identity, then erases or pseudonymises application records in a Prisma transaction. Some transaction, payment, bid, sale, dispute and Stripe references remain.
- The same service preserves sold-vehicle damage evidence under `retained-evidence/` and repoints snapshot references before erasing the seller's originals. Retained material needs a documented purpose and retention period; its existence alone does not prove that every retained field is necessary.
- `backend/prisma/manual-migrations/20260925_account_deletion_auth_trigger_safety.sql` defines an `auth.users` deletion trigger that pseudonymises core `public.users` fields. **Read-only production verification on 18 December 2026 confirmed that the trigger is installed and enabled, matches the checked-in safety definition, uses a restricted search path, and is not directly executable by public client roles.** No account was deleted during that verification. Its wider Storage/KYC/transient cleanup remains the application's responsibility.

## 1. Authored message text is retained more broadly than the description

**Evidence:** In `UsersService.deleteAccount`, `tx.message.updateMany` selects every message with `senderId: userId` and clears attachment fields only. It does not change `content` or select only transaction/safety conversations. The adjacent comment and returned `retainedRecordClasses` describe transactional chat, but the implementation also retains other authored chat text.

**Minimal follow-up:** Define explicit evidence relations and holds, then erase or tombstone the deleting user's text outside those relations. Use actual sale, service-job, dispute and moderation/report relationships; a broad chat-context label is insufficient. Preserve other participants' records and referenced evidence without indiscriminately deleting shared rooms.

`backend/prisma/schema.prisma` shows `ChatRoom` links to listings, service jobs, dispute rooms and reports; `ChatReport.messageContent` stores a separate text snapshot. Review copied report text, support notes and derived replies when determining the erasure boundary. Do not describe all retained chat as transactional until selection and cleanup enforce that claim.

**Validation needed:** Ordinary unheld chat text is erased; held evidence survives; deleting one user does not erase another participant's messages; copied text follows the same documented retention rule.

## 2. Cleanup needs durable recovery after irreversible phases

**Original evidence:** At the audited base, `deleteAccount` erased storage and called `deleteSupabaseIdentity` before its broader Prisma transaction. It rejected a user whose `deletedAt` was already set. No durable erasure-request model, phase checkpoint or recovery worker was present in the inspected paths.

If Auth deletion succeeds and the application transaction fails, the normal authenticated endpoint may no longer provide a retry path. The verified Auth trigger protects core account fields, but cannot finish the wider cleanup. This is not a claim that core PII is wholly unprotected.

**Prepared correction, not deployed:** The separate recovery candidate persists a private deletion request before irreversible work, checkpoints Storage/Auth phases, uses token-fenced server leases, and commits application cleanup and its completion marker together. A bounded server worker resumes persisted requests without user authentication or a fresh `deletedAt` eligibility check, while retaining the live-auction safeguards. Failed requests remain retryable with capped backoff. See `docs/account-deletion-recovery-20261218.md` for the candidate's exact scope, validation and limitations.

The original `UsersController.deleteMe` also rejected when session destruction failed after erasure. The separate candidate returns successful erasure after a bounded best-effort session/cookie cleanup, while a merely queued or failed erasure still does not return success.

**Remaining write-window limitation:** An already-issued Supabase JWT can remain valid until expiry after Auth deletion. The candidate refetches file references immediately before Auth removal, including on pre-Auth retries, but does not introduce a global mutation barrier for direct Storage requests or already-authorised application work. It must not be described as proving that no later file can be created. See [Supabase's user-data guidance](https://supabase.com/docs/guides/auth/managing-user-data#deleting-users). Broader token/session enforcement and Storage policy changes are outside this reliability correction.

## 3. Apple provider authorisation is not automatically revoked by this patch

**Evidence:** The audited backend calls Supabase `auth.admin.deleteUser`. Repository searches did not find an Apple `appleid.apple.com` revocation request or stored `provider_refresh_token`. Local logout and removal of the Supabase identity are not evidence that Apple authorisation was revoked.

[Apple TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple) describes secure server handling of Apple credentials for revocation and a manual-revocation fallback when credentials are unavailable. Implement and validate the supported server token lifecycle for new Apple accounts. Do not put provider secrets into UI logs or general client persistence.

For existing accounts without a usable token, deletion must still complete. The iOS completion alert provides optional instructions to remove CarMazium under **iPhone Settings → your name → Sign in with Apple → CarMazium → Delete**, following [Apple's support instructions](https://support.apple.com/en-gb/102571). It does not require this step before deleting the CarMazium account or claim automatic revocation.

## Release evidence still required

Use a disposable account on a physical iPhone to record sign-in, the visible deletion entry, typed confirmation and the completed deletion alert. Verify the account can no longer authenticate, and inspect the account's backend erasure result with appropriate test fixtures. The trigger's presence was verified read-only; retention rules, deployed recovery behaviour, residual token/write handling and Apple revocation remain separate verification items. The recording alone cannot prove them.
