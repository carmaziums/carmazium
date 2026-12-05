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
