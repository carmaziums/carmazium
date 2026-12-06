# Native authentication recovery verification

Date: 5 December 2026 (Europe/London).

A temporary backend timeout during the normal Expo app journey previously cleared the displayed user and workspace, although Supabase still retained the saved session. The recorded warning was `REQUEST_TIMEOUT`. Fast Refresh and intermittent laptop DNS were possible triggers; the exact trigger was not attributed to a workspace-selection defect.

The correction retains the remembered account during transient verification failure and presents a retry screen. Private screens, chat/socket providers and other private providers are unmounted while verification is paused. Authenticated non-bootstrap API requests are blocked; earlier in-flight workspace responses are discarded. Push registration and authenticated heartbeat work pause as well. Retry uses the saved session and requires a fresh backend profile matching the current Supabase actor. A successful retry cannot restore a removed business membership.

Generation and current-actor checks cover logout, a newer explicit login, an external Supabase account change and workspace changes. A stale-token authentication failure cannot revoke the newer session. Optional partner-role elevation remains bound to its initiating actor; an ordinary permission denial on that optional operation preserves the verified buyer session. Definitive profile authorization failures clear local authority.

Expired-session cleanup now calls Supabase with `scope: 'local'`. Late cleanup cannot detach a newer account's seller draft. Password-recovery callbacks clear private authority and open the reset flow without bridging restricted recovery credentials. Existing unverified-email sign-out behavior was not changed or exercised against real accounts.

The recovery view uses a safe-area scroll container with scalable text and controls. A canonical service-job return received during recovery retains only an in-memory job identifier and account/workspace binding. It is consumed once after fresh verification for that same account and workspace; logout, a different account or a changed workspace discards it. URL tokens, payment status hints and amounts are not retained or treated as proof of payment.

## Validation

The final focused run passed **110 of 110 tests**, with no skips. Native TypeScript completed with exit code 0. A read-only peer review found no remaining blocker in the reviewed correction.

Run from `carmazium app/carmazium app`:

```text
node --test scripts/test-auth-recovery.test.mjs scripts/test-native-workspace.test.mjs scripts/test-auth-subscription.test.mjs scripts/test-chat-workspace.test.mjs scripts/test-tradexchange-entry-links.test.mjs scripts/test-guided-tour.test.mjs scripts/test-tour-voice.test.mjs
node node_modules/typescript/bin/tsc --noEmit
```

The new behavioral regressions are in `carmazium app/carmazium app/scripts/test-auth-recovery.test.mjs`. They execute the actual auth store, workspace guard, API client and recovery boundary with synthetic local dependencies. They include timeout/retry, cold restore, login timeout without another password sign-in, invalid profile authorization, account/workspace races, local cleanup, optional-role permission failure, password-recovery isolation, and bounded return-route replay. Existing workspace, chat, auth subscription, entry-link and guided-tour suites also ran.

Sanitized local execution logs:

- `C:\Users\Dell\AppData\Local\Temp\normal-app-auth-recovery-tests.log`
- `C:\Users\Dell\AppData\Local\Temp\normal-app-auth-typecheck-final.log`

The mobile authentication workflow runs the recovery and workspace tests and watches their source paths.

## Acceptance limits

Post-fix ordinary-app runtime recovery and the complete owner/customer/staff service journeys remain pending. The prior normal full-app run used Expo Go on an Android emulator, real allowlisted Supabase identities, and an isolated local database containing explicitly synthetic business eligibility and prices. It was not a signed-binary, physical-device, production-eligibility or live-payment acceptance run.

No production writes, global sign-outs, original installed-app changes, or other-device session revocations were performed for this correction. The local QA host still blocks payments. No new completion percentage is inferred from these regression results.


## Remote identity availability follow-up

A later ordinary-app run showed a network-failure banner followed by a sign-in prompt while the isolated API remained healthy. The host log recorded a Supabase DNS lookup failure. Source inspection found that both remote identity methods returned the same null result for a rejected token and an unavailable upstream. The host consequently converted a network failure into HTTP 401. The exact request that caused that observed prompt was not captured; this source defect was independently reproduced with controlled SDK responses.

`AuthService.getSupabaseIdentity` and the remote fallback of `verifySupabaseToken` now use the same strict remote read. They still require actual Supabase verification. They never substitute a cached or synthetic identity when the remote read is unavailable.

| Remote getUser result | Outcome |
| --- | --- |
| HTTP 400, 401, 403, 404 or 422, or AuthSessionMissingError / AuthInvalidJwtError | Invalid identity; existing callers return 401 |
| AuthRetryableFetchError (including one carrying a 400 status) | Controlled 503; no access granted |
| Network/DNS/timeout, HTTP 408/425/429, any 5xx, other error status or unknown error | Controlled 503; no access granted |
| Successful verified user | Existing identity/local-account resolution continues |
| Missing token or successful response without a user | Existing invalid-identity behavior |

The 503 message contains no upstream message, headers, body, token or account data. The login bridge, bearer guard, admin step-up and user-sync caller preserve the 503. Tests assert that an unavailable remote identity neither writes identity/role rows, attaches a user, rotates a session nor grants access. The existing locally verified signature path is unchanged. Definitive invalid-token, account-deletion and signup-concurrency behavior remains covered.

The focused backend run passed 105/105 tests, including 68 new availability/caller cases. All 47 isolated-host guards passed against the rebuilt compiled application, with no external network or listening server in those tests. Backend TypeScript and Nest build both completed with exit code 0. Run from `backend`:

```text
node node_modules/jest/bin/jest.js --runInBand src/auth/identity-availability.spec.ts src/auth/guards/session-auth.guard.spec.ts src/auth/guards/roles.guard.spec.ts src/auth/session-lifetime.spec.ts src/users/account-reregistration.spec.ts src/users/signup-concurrency.spec.ts
node --test scripts/test-native-marketplace-normal-app-qa-host.test.mjs scripts/test-native-marketplace-normal-app-qa-identities.test.mjs scripts/test-native-marketplace-normal-app-qa-fixtures.test.mjs scripts/test-native-marketplace-qa-host.test.mjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node node_modules/@nestjs/cli/bin/nest.js build
```

The isolated host now records only an event name, timestamp and HTTP response status. It records no request URL, account identifier, request/response body or authentication material. Sanitized test/build logs are `normal-app-identity-availability-tests.log`, `normal-app-identity-all-host-guards.log`, `normal-app-identity-typecheck.log` and `normal-app-identity-build.log` in the same temporary log directory above.

The replacement local host was built from HEAD `31091b7c1e7bec05e38d796f7052d359733f5cd5` plus the reviewed auth/host changes and concurrent payment-service fixes. Its 386 implementation/schema/host file digest matched before and after compilation: `8cd2357f6b77163cac504f8779da80c0159752cb45340683ffea45319435fbf9`. The compiled auth service SHA256 was `7aa45c16a3bd1135546094fb497cec82caca1c7db1760b84a4ebff4dc743a414`. These identify this local compiled snapshot, not a released binary.

After this host restart the staff account completed an ordinary visible sign-in and returned to the marketplace with signed-in comparison controls. Complete owner/customer/staff booking and recovery acceptance remains pending. Payment flags remain disabled, the original installed app and original database remain unchanged, and no completion percentage is inferred.
