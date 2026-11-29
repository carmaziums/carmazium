# Apple sign-in and email delivery investigation — 29 November 2026

## Verified findings

Read-only aggregate queries against the production `mazium` project found 10 Apple-provider accounts, all confirmed in Supabase Auth and all email-verified in the application database. Six used Apple private-relay addresses. This does not prove notification delivery or completion of dealer identity/KYC checks.

A recent Gmail delivery report explicitly rejects the production sender:

`550 5.1.1 <info@carmazium.com>: unauthorized sender`

The original message uses `info@carmazium.com` for both From and Return-Path and has a DKIM signature with `d=carmazium.com; s=carmazium2026`. Public DNS publishes Google SPF and that DKIM selector. DNS publication alone is not an end-to-end authentication or delivery test.

The owner's screenshot concerns a different failure: the recipient's Gmail inbox is full. Removing Apple private relay would not fix that.

Auth logs also contain expired/used verification links. The callback only handled query errors, not errors in URL fragments, and its timeout could remove an error screen after 15 seconds.

## Implemented changes

- Carry the confirmation timestamp verified by Supabase `getUser(token)` into initial `/users/sync`, including the concurrent-insert recovery path. Do not trust request-body flags, editable user metadata, provider names or email domains as verification evidence.
- Handle callback errors from either query or fragment and keep the recovery instructions visible.
- Provide `/auth/verify-email` with email resend, cooldown, delivery-error feedback, mailbox-storage and Apple sign-in guidance, and a support route for inaccessible/incorrect account emails.
- Route unconfirmed password logins to the recovery page. Onboarding can recheck confirmation and refresh the signed-in session.
- Update MaziuM support knowledge to explain email verification separately from identity/KYC.
- No database/schema changes, bulk verification, new app binaries or store submissions.

## Apple configuration completed

Signed in to the existing CarMazium Apple Developer team `7TX7C837ZF`, confirmed that Email Sources was empty, and registered `carmazium.com`. Apple displayed **Email Source Registration Complete** and the saved domain row shows a green **SPF** validation result. This resolves the missing sender registration for the observed `info@carmazium.com` sender. No app identifiers, signing identities or store submissions were changed.

Operational follow-up: end-to-end receipt in a controlled Apple relay inbox remains untested. The workflow below records the configuration/checks for future maintenance.

1. Select the existing CarMazium app's developer team (do not change bundle IDs, signing identities or app ownership).
2. In Certificates, Identifiers & Profiles → Services → Sign in with Apple for Email Communication, inspect registered Email Sources.
3. Register/validate `carmazium.com` and the actual sender `info@carmazium.com` as appropriate. Check every active mail provider's actual envelope/header sender; do not assume the Resend fallback uses the same envelope domain.
4. Preserve Google SPF/DKIM. Check Apple's validation result and resolve only a demonstrated mismatch.
5. Verify delivery using a controlled Apple relay test account. Do not mass-resend customer mail as a test.

Apple guidance: https://developer.apple.com/help/account/capabilities/configure-private-email-relay-service

## Validation

- Targeted backend authentication, signup concurrency and re-registration: 18 tests passed.
- Web authentication recovery and existing login/session regression tests: 22 passed.
- Backend typecheck/build and frontend TypeScript check passed.
- Full backend run: 2,276 passed, 69 skipped; the sole failure requested a refreshed knowledge-source fingerprint after changing login. Knowledge guidance and its manifest were subsequently updated and that check rerun.
- All six GitHub PR workflows and both Vercel preview builds passed for code commit `7f31739d6f525380972b276e9bf8892f75d252ba`.
- Production web build passed locally. Browser preview verified fragment-based expired-link recovery, navigation to the resend page and required-email validation; no customer email was sent.
- Apple sender registration completed with green SPF validation. End-to-end mailbox receipt remains untested.
