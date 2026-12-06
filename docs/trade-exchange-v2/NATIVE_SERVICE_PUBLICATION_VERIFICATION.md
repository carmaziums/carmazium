# Native saved-service publication verification — 5 December 2026

The existing owner Service prices screen now exposes compact publication controls for saved delivery, collection, recovery and inspection revisions. This closes the missing native publication action without creating another dashboard or navigation route.

## Canonical behavior

- Existing preparation and marketplace feature flags remain unchanged. Publication controls require the marketplace flag and the verified owner's own current business workspace.
- The owner selects an exact saved service revision, checks server readiness, and explicitly publishes or pauses it. Unsaved/invalid drafts, pending operations, blur, account/workspace changes and changed revision bindings block actions.
- Both publication reads and writes use the existing canonical endpoints. A fresh owner check precedes dispatch; Publish then repeats readiness immediately before its POST. Requests bind the expected actor UUID, and responses must match the exact revision and strict boolean/reason contract.
- Server authority remains unchanged: current KYC, service approval/insurance, configuration, visibility, operating-base/pricing readiness, latest-revision publication and partner agreement are still enforced.
- Pause appends the canonical category-wide publication event. The server's discovery predicate selects the greatest publication sequence across the capability/category; accepted bookings and historical records are unchanged.
- The legacy draft-list `published: false` field is never presented as public-state authority. The UI shows readiness and confirmed action notices, without claiming a continuously current published state.
- An uncertain POST is never automatically retried. A synchronous latch blocks further edits/publication before React renders the reload state; an explicit successful reload is required. Readiness failures remain manually retryable.

## Verification

Command from the native app directory:

```text
node --test scripts/test-provider-publication.test.mjs scripts/test-provider-pricing.test.mjs
node_modules/.bin/tsc --noEmit
```

Final local results: **73/73 tests passed** (18 new publication cases plus 55 existing pricing regressions), process 27248 exit 0. Native TypeScript process 20796 exited 0. Scoped diff whitespace check passed.

The new tests render the real owner screen and publication component against controlled API/account/workspace adapters. They cover all four exact service revisions; explicit pause; feature-off behavior; fresh readiness denial; malformed/foreign readiness; owner and contractor binding; unknown revision/action; same-cycle dirty and selection races; duplicate actions; pending edit/navigation exclusion; workspace changes at both awaited authority steps; blur/unmount; uncertain or mismatched POST results; manual reload; read retry; refocus to a newer revision; and no saved revisions.

Two defects were reproduced before their corrections:

1. Empty revision data made two optional IDs compare equal and dereferenced null readiness. The explicit empty-state regression failed, then passed after requiring both objects.
2. A lost Publish response followed by a retained Pause callback before React committed dispatched two POSTs. The regression failed with 2 versus 1, then passed after the synchronous uncertainty latch.

Independent read-only review by the radius agent covered owner/workspace/revision authority, lifecycle guards, readiness, pending/unsaved exclusion and response uncertainty. No backend behavior or test fixture data was changed.

## Limits

This is native component/API-contract evidence with controlled responses. No normal app bundle refresh, device interaction, authenticated publication, server route activation, Google/Stripe/storage traffic, production deployment or new acceptance credit occurred. The QA host publication routes remain a separately reviewed activation step.

Full native service authoring is still broader than this slice: the screen edits existing prices and vehicle conditions but does not create all title/coverage/hours/inspection-package settings. Publication is available for saved settings that pass the existing canonical server checks; this note does not claim complete native authoring or the full #1054 compound criterion.
