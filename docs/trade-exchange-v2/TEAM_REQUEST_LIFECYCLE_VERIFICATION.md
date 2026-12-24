# Team onboarding request lifecycle verification

Date: 4 December 2026 (Europe/London). Continuation of existing draft PR #1061 from `49e5760679716b95b3b4e207b4f10f379bfd279e`.

## Corrected behaviour

The existing web TradeExchangeTeamAccess and native DealerTeamScreen now acquire a synchronous write lock before submitting a capability application or permission change. Repeated taps before React redraws issue one request, and refresh cannot discard a draft while its save is in flight.

Refresh responses are ordered: an older delayed response cannot replace newer business permissions. A failed refresh removes the editable stale state. Leaving the native screen, refocusing it or unmounting either component invalidates pending UI updates; a completed old request cannot announce success or refresh the new screen.

Runtime guards reject malformed team data, a capability response for the wrong service, non-pending/non-approved application responses, and permission responses for a different business/email or with flags that differ from the submitted draft. A failed or unverified write requires a fresh read before another edit. These guards complement the existing server authorization; they do not grant access or undo a request that the server already accepted.

Native permission controls expose accessible labels/state, use 48 dp row/save heights, and label the retained historical canQuote permission as Legacy quotes. New service bidding is not introduced.

## Verification

- **18 rendered interaction/contract tests passed**, exercising the actual web and native component handlers with deliberately deferred, failed and malformed API responses. The native focus/blur lifecycle is simulated.
- The complete current dashboard/service command passed **238 tests, zero failures or skips**. This includes the 18 new tests and overlaps earlier regression totals; do not add them together.
- Web and native TypeScript passed.
- All 118 existing reviewed knowledge source fingerprints remained current; no policy snapshot was regenerated.
- The response helpers are identical across web/native, with parity enforced by the new test.
- The new suite and relevant source paths are registered in Mobile Listing CI.

Test source: `carmazium app/carmazium app/scripts/test-team-request-lifecycle.test.mjs`. Reproduce from the native app directory with `node --test scripts/test-team-request-lifecycle.test.mjs`; the broader command is in `.github/workflows/mobile-listing-ci.yml`.

## Scope and acceptance

This run uses synthetic API responses in React test renderer. It is not actual browser, emulator, physical-device or authenticated end-to-end acceptance. Earlier real-account HTTP and Chrome visual evidence remains separately documented in [AUTHENTICATED_TEAM_HTTP_VERIFICATION.md](AUTHENTICATED_TEAM_HTTP_VERIFICATION.md). No new visual contrast claim is made from these interaction tests.

General staff invitation/removal flows are outside this correction. The native screen focus guard does not add a workspace selector. Server-side capability concurrency/idempotency remains covered by the existing separate backend tests.

No account, profile, production schema/configuration, historical record or external notification was changed. No credentials, private storage, Stripe or routing network call was needed. No deployment, migration, marketplace activation or store release.

Full authenticated capability/staff UI, completion continuity and physical-device acceptance remain open. #1051 stays 6/7, #1052 4/7 and #1053 uncredited: **53.79% verified weighted component acceptance / 46.21% remaining**.

## Release-suite compatibility correction

Initial head `1adce442cad9214b7fde84a3d5bb00f648e1bff7` passed ten workflows but failed Release Certification: the older dealer-business rendered fixture did not register the newly imported real response validator, and its synthetic team omitted existing API fields (business/capability IDs and Connect connected state). The fixture now executes the actual validator with a complete representative response; no application guard or assertion was removed. The empty-team business approval/payout test remains intact.

After correction, the complete `node --test scripts/*.test.mjs` native interaction suite passed **460 tests, zero failures or skips**. This includes the 238-test dashboard/service subset, so totals are not added. Exact final-head CI is recorded in the existing PR and acceptance trackers.
