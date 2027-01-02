# Apple grant recovery and deletion review, 19 December 2026

PR 1089 follows the 6708e31e app candidates. Those binaries do not contain this change.
## 24 December 2026

App Store Connect accepted 1.0.2 (17) into Waiting for Review. The selected build was changed from 15 to 17. The recording and updated notes persisted on reload, automatic release is selected, and the 174 available territories exclude China mainland. No Android release change. Build 17 cannot capture the provider grant. The review notes disclose that limitation.

The owner approved server credential setup. The encrypted grant migration was applied to the intended project. The private table is empty with RLS on, owned by postgres, and neither anon nor authenticated has table access. The three server settings below were staged on Fly without deployment. A dedicated Apple key was created without replacing the existing key. Local ES256 verification passed. Renew the staged client secret before 12 June 2027. Check actual Apple acceptance on a controlled session. Never place keys, tokens, secret values or account identifiers in this document.

Web session storage now keeps only the matching live callback grant for up to 30 seconds in memory if Supabase consumed the original URL. Capture is one-use. Web waits before navigating. Both clients retry a transient delivery failure once. Tests on the branch passed for 43 web/mobile checks and 16 backend checks including the loopback PostgreSQL 17 deletion suite with synthetic provider responses. Repeat after integration. No customer account mutation. The payment question and live Apple-linked device test are still open.

Before switching on the public client flags, verify server deployment and queue permissions, then use a controlled build and an authorised disposable Apple-linked identity. Verify absence of a provider token is handled separately from transport failure. A user signing in solely by email cannot provide an Apple grant. Do not mark old identities revoked merely because deletion succeeded.

## Activation and verification

1. Confirm the Apple Services ID used by the Supabase browser OAuth flow and the Apple subject recorded in auth.identities. Never accept a subject from the phone. Confirm the real callback contains a provider_refresh_token. A Supabase session refresh_token cannot be used to revoke Apple access.
2. Review and apply backend/prisma/manual-migrations/20261219_apple_grants.sql only under the intended backend role. Verify table ownership and RLS including no anon or authenticated access. The encrypted row has no cascading Auth FK.
3. Configure APPLE_OAUTH_CLIENT_ID, APPLE_OAUTH_CLIENT_SECRET and APPLE_GRANT_KEY_B64 only in the server secret manager. The latter must decode to 32 random bytes. Preserve that key and client ID while rows exist. Schedule renewal of the Apple client secret before expiration. Never set private credentials as Expo or Next public variables. No secrets are present here.
4. Confirm the private worker can read the queue, then test the opt-in EXPO_PUBLIC_APPLE_GRANTS and NEXT_PUBLIC_APPLE_GRANTS switches set to true on controlled builds. Verify successful registration of the encrypted grant before relying on automatic revocation. Capture failure leaves sign-in available and requires another Apple sign-in. A missing or stale grant cannot be inferred from a successful login.
5. Delete only an authorised Apple test account. Check the deletion journal completes and the prior bearer fails. After the two-minute worker runs confirm the grant row disappears after Apple returns HTTP 200. A provider failure retains the row with exponential backoff and a fresh lease. Alert on retry warnings. Never dump raw request bodies, session URLs, JWTs or ciphertext into evidence.
6. Apple-linked legacy accounts without a usable grant still need an explicit reauthorisation path or manual Apple Settings guidance. Do not block account deletion on provider availability. A successful deletion is distinct from confirmed provider revocation.

## Test and retention scope

The isolated integration suite uses synthetic Apple responses and real PostgreSQL. It covers subject mismatch, storage, successful deletion, provider failure and concurrent recovery. Unit tests additionally cover incorrect audience, issuer, expiry, wrong account, unconfigured mode and encrypted storage. Live Apple behaviour is unverified.

The cleanup transaction tombstones ordinary authored text and clears its client message identifier. The other participant's messages, reported rooms, disputes and transaction evidence are protected. No historical cleanup ran. Older pre-journal identities, listing file ownership and copied report retention require separate review. Never automatically infer deletion authority from missing journal data.
