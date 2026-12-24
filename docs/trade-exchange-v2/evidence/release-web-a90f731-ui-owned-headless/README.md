# Exact integrated candidate: valid isolated browser measurements — 24 December 2026

Source: `a90f7319e688f2249976a910ae39529c26598470` (13/13 PR workflows successful; Release Certification 51541809840). Specialist parent `59b6242f79df1ff0ee638e04f3ae8bc708359f10`. Release web runner parent blob matches exact integrated candidate (3ebe06abf90bd0480bfd049049c80341635505c8). No application runtime, auth, financial, workspace, navigation, or feature flag changes.

Previous candidate's 24 hidden-page measurements were invalid. The new launcher starts a fresh headless Chrome profile with an ephemeral loopback debugging port, verifies genuine visible-document FCP/LCP at 390 and 1440 pixels, and runs the existing read-only release lab against that dedicated browser. Visibility validation is unchanged. The original shared Chrome profile is not used. The runner restricts the selected debugging endpoint to loopback. Exact-source disposable Next production build, synthetic inventory and read-only adapter; marketplace on, provider drafts and discovery geography off. UI-only mutex and port checks before/after; no live API, payment, production deployment, or expense.

- Production build succeeded, 118939.8511 ms.
- 53/53 HTTP/SEO assertions passed across 16 routes.
- 24/24 browser measurements valid, no sampled page errors; 16 directory samples each rendered 20 synthetic cards. 390/1440 viewport; cache disabled/enabled; 3 repetitions for each mobile route/cache combination, one for desktop.
- FCP 56–156 ms; LCP 84–436 ms; observed no-input layout shift sum 0 in all samples. These are unthrottled local synthetic lab observations, not production/user timing, a field percentile, Lighthouse, INP, full session-window CLS, a contractual performance target, or full accessibility certification. The benchmark has no agreed numeric threshold; exit 0 confirms completeness and HTTP checks, not speed acceptance.
- Six screenshots retained; not owner approval, signed-device or production evidence.
- Exit 0; owned browser profile removed, Chrome exited, synthetic probe server and adapter stopped, temporary source removed, preview stopped, all owned contexts disposed, no listeners on 8139/8141. Raw report SHA256 FB7041F027CB469E0F2AB66C07B2C8AD945B41E949D8B8DF52D4A36490E78903.

Reproduce from the isolated UI worktree, with dependencies available, no competing processes on lab ports, and an exclusive UI lease:

`node scripts/qa/verify-tradexchange-perf-browser-preflight.cjs a90f7319e688f2249976a910ae39529c26598470 on unique-run-label`

No full criterion proposed. Signed Android/iOS authenticated journeys and owner visual approval remain mandatory; authorized GitHub dispatch still unavailable in the specialist connector (exact SHA green, no matching manual run at inspection). Existing branch-level preview isolation is a separate issue: read-only Vercel listing confirmed both projects automatically made READY previews from the previous specialist push. This checkpoint remains a local scoped commit for Director handoff rather than triggering another preview; Director owns deployment guard and integration. Do not change shared deployment settings from the UI stream.
