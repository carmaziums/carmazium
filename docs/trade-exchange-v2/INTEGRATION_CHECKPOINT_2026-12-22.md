# TradeXchange integration checkpoint - 22 December 2026

Original feature head: 659bd769f6e99d20a49516fd96054efd24647fae.
Main integration head: bf3f01f472bb5ba9df43da88d6252f38c69a8f72.

Formal weighted component acceptance: 34/48, 64.88%; 35.12 points remaining.
No new acceptance credit. Integration conflict inventory: 8/25 reconciled, 17 remaining.
The prior original workspace (CarMazium-TradeExchange2-20261202) remains untouched.

## Single canonical workspace compatibility
- The adapter reads and delegates to the one canonical Zustand workspace store, with stable snapshots for React. It maintains no second account-selection state.
- Existing pricing, saved-provider and operating-base consumers and their test fixtures now use that adapter. The actual legacy hook hides scope while the account is revalidated.
- Suspension invalidates prior generations. Verified same-account refresh restores a still-authorised selection; expired, forged and revoked memberships fail closed. Provider Work uses explicit personal API scope rather than inheriting an employer context.
- Corrected a Windows encoding discrepancy in the previously reconciled nativeWorkspace model by restoring the exact reviewed main Git blob ab5147722f821dd106f825dfcb3b3c289798941e.
- Reconciled network reachability test fixture to canonical scope and verified profile status.
- Existing dependency directories were linked read-only for tests; no dependency install or production actions.

## Evidence
154/154 distinct targeted tests passed across operating-base privacy and consent, saved-provider isolation, pricing, publication, transport conditions, single-store adapter (5 new), API recovery and permission checks (12 previous). Six additional network reachability tests passed. Total 160/160 in this run. All local and fixture-based, not signed device or live acceptance. Full integration and typecheck remain pending.

## Next planned microtask (1.0 planned percentage point; no partial formal credit)
Resolve authStore using the canonical store and preserve feature auth-recovery state, pending service return, sign-out cleanup, explicit OAuth role intent, current main actor guards, membership refresh and no private scope during recovery. Then resolve RootNavigator and App auth recovery boundaries. Update legacy auth/workspace and other API mocks to exercise one canonical store, and verify workspace probe 401 redirect with same-token and generation checks. Preserve all existing tests. No release or payment activation.

Rollback: keep both original commits unchanged, preserve original dirty workspace, and retain isolated staged changes until merged integration passes. No commit possible safely while unmerged entries remain.

## Checkpoint 6 - provider and dealer workspace UI reconciliation (22 December)

Previous checkpoint's starting index: 9/25 conflicts resolved, 16 remaining. The current exact remote feature and main heads were unchanged. Three more original conflict files reconciled and staged, now 12/25 (48%), 13 remaining. Formal weighted progress remains 34/48 and 64.88%; 35.12 points outstanding. No gate credited.

- ProviderOverviewScreen uses one verified workspace identity, owner-only setup/pricing, fixed-price discovery, legacy assigned work, honest allocation labels and responsive layout. Guards stale reads and job-detail callbacks by rendered workspace identity/generation.
- DealerGate no longer mounts private content or fetches permissions during profile suspension; Personal cannot inherit business access; legacy owner setup exception limited to KYC. Staff permission and verification checks remain.
- BusinessDashboardCards keeps approved solid colours and theme-appropriate status, editor and alert labels.
- Added four provider regression cases and five DealerGate cases with React/Zustand fixtures. Focused suite 47/47; targeted dashboard light/dark contrast cases 2/2, total 49/49. Initial syntax defect in gate caught and corrected before final rerun. Scoped staged diff check and encoding checks passed. CI retains added regressions.
- GitHub checkpoint: https://github.com/carmaziums/carmazium/pull/1061#issuecomment-7940585339
- Next planned 1-point microtask: authStore recovery, OAuth/logout, pending service return and verified canonical scope; then App/RootNavigator and remaining navigation/chat. No commit/push until unresolved merge entries cleared and integrated checks pass. No live payments, migration or release. Preserve original workspace and exact heads.

## Checkpoint 7 - scoped chat and account header (22 December)

Formal acceptance unchanged: 34/48, 64.88%; 35.12 points remaining. Exact feature 659bd769f6e99d20a49516fd96054efd24647fae and main bf3f01f472bb5ba9df43da88d6252f38c69a8f72 independently rechecked. Two more original conflict files reconciled, 14/25 (56%), 11 remain. No competing process found at start; original dirty workspace untouched.

- ChatScreen preserves service-side read receipt semantics and main's workspace-bound operations. Old message, typing, and read events and queued React updaters are denied after scope invalidation.
- WebsiteTopBar uses canonical verified workspace; old delayed navigation and confirmation callbacks are cancelled; generation change closes stale account menu. Retained existing dashboard chooser shortcut rather than nested/duplicate selector. Click counts and physical-device navigation unaccepted.
- Eight new callback tests passed, combined 42/42 focused local cases (8 new, 34 existing). Tests use extracted actual screen callbacks and real canonical Zustand for header. No integrated typecheck or device/live acceptance. CI includes both new tests and path filters. A mixed-line-ending anchor failed before writing and was corrected; final tests and staged diff checks passed.
- GitHub: https://github.com/carmaziums/carmazium/pull/1061#issuecomment-7942202414
- Master register appended without overwriting history: https://chatgpt.com/library?file_id=libfile_46defd7cf474819189a9ce39f3af8efc
- Next 1-point planned microtask: reconcile authStore in bounded sections, retain operation/identity revisions, OAuth/sign-out cleanup barrier, verified recovery and actor-bound service return. Adapt legacy tests to canonical Zustand and current wait-for-cleanup semantics; then App/RootNavigator. No commit until conflict-free integrated checks pass. No production change, payment, migration, paid activation or release.


## Checkpoint 10 - 22 December 2026

- Verified 34/48 gates, 64.88% weighted, 35.12 points remaining; no new formal credit. #1047-1056 reviewed against latest weighted register. 17/25 original integration conflict files resolved (68%); 8 unresolved. Remote feature 659bd769f and main 285e8fd11 unchanged, merge head bf3f01f47. Main dependency delta still pending.
- Reconciled GlobalDrawer with canonical WorkspaceSelector, verified actor and scope, cancellation of old callbacks, support thread response protection and sign-out confirmation checks. Private drawer content suppressed during recovery. New drawer callback tests 8/8; combined drawer/header/tab/root 26/26; independent dashboard/navigation parity 21/21. Total 47 distinct focused tests. TSX syntax and scoped diff check passed. Mobile CI includes new tests, fixed malformed combined path filter. No new weighted credit, commit, push, production, spending or release. Tests use synthetic API/navigation, no device proof.
- GitHub checkpoint: https://github.com/carmaziums/carmazium/pull/1061#issuecomment-7947854686. Next 1.0-point planned authStore recovery/identity/OAuth/logout/pending service return reconciliation, then App/ChatContext/parity guards. Original dirty workspace untouched; don't merge until conflict-free full checks and reconcile new main.


## Checkpoint 11 - auth expiry and workspace controls (22 December 2026)

- Partial local authStore reconciliation: 4 of 19 conflict blocks resolved, 15 remain in the same file; knowledge fingerprint manifest still unmerged. No full-file or weighted acceptance credit.
- Reconciled sign-out cleanup barrier with recovery state, canonical workspace invalidation and local-only Supabase expiry sign-out. Return navigation now binds the saved destination to the verified actor and selected workspace; unverified scopes are not retained.
- Password recovery invalidates both existing operation counters. Workspace controls delegate to the single canonical adapter instead of independently granting a presentation role. Deferred SIGNED_OUT filter permits remote recovery expiry but suppresses local cleanup and pending verification notifications.
- Added test-tradexchange-auth-expiry-merge.test.cjs: 8/8 focused extracted-callback tests passed. These use synthetic dependencies and cannot establish complete auth-store, device, or commercial acceptance.
- Remaining: reconcile login, signup, initializeAuth, logout, OAuth and full canonical subscription/refresh semantics; consolidate operation counters; review all knowledge source changes before fingerprint updates; incorporate newer main; run full regression/type checks. No commit/push, migration, release or live-payment changes. Original feature workspace not modified.
- Last formal verified weighted score remains 64.88%; 35.12 percentage points outstanding. The local file remains deliberately unmerged until all blocks are resolved and integrated tests pass.


## Visual design correction - 22 December 2026

Owner feedback: the existing TradeXchange page looked robotic and did not match the previously agreed high-tech visual design. This is now a separate release acceptance requirement, not satisfied by backend test coverage.

- Recovered original agreed visual direction: cinematic automotive imagery, dark navy with restrained red/white typography, large TradeXchange red-X wordmark, professional service tiles, and service discovery ahead of fees or operational panels. Use existing site design and keep current auction, retail, KYC, dashboard and admin functions intact.
- Redesigned both /auctions feature states in src/app/auctions/page.tsx and src/components/tradexchange/marketplace/TradeServicesHome.tsx. The legacy fee information is retained but follows customer service choices. The new marketplace presents four independent fixed-price categories with real existing photos, a short find/compare/calculate/book explanation and separate provider onboarding. No made-up providers, prices or ratings.
- Restored related auction, finance and warranty entry points in the new marketplace, with existing availability flags, verified-dealer guidance, and existing account actions (old paid-job request CTAs disabled in the new preview). No new transaction paths, flags, pricing, backend or production changes.
- 20/20 focused SSR/link/permission/SEO tests passed. The offline Chrome fixture rendered actual components and site CSS with synthetic flags, framework image/link and account mocks. First screenshot fixture omitted Next Image fill positioning; corrected its mock, then reran after adding related services. Final evidence: visual-redesign-20261222-v3; all six combinations at 1440/390/320 pixels (320 dark with 130% text) had loaded images and no detected horizontal overflow. This is not full live-site or installed app verification.
- Required before approval: owner reviews final screenshots; improve remaining marketplace provider cards, comparison and booking screens to the same premium design; implement matching Android/iOS landing experience and verify signed device builds; run actual authenticated route/feature and accessibility checks; complete integration and re-review knowledge source manifest. Do not reactivate bidding, publish dummy inventory or activate booking/payment during visual work. No new weighted progress credit.


## 22 December 2026 | Four-stream coordination and reviewed integration checkpoint

**34/48 original scored criteria; 64.88% weighted (35.12 points remain).** Recomputed using exact fractions: 5*3/5 + 15*6/6 + 10*4/6 + 15*4/5 + 10*7/7 + 10*4/7 + 15*0/2 + 10*3/4 + 10*3/6 = 64.88095238. The historical 5 December 63.21% paragraph remains historical; the top current table has been corrected. Procedural lines and P2 are unweighted. No new original criterion was accepted.

Reviewed and staged two specialist commits into the Director-owned integration workspace without touching the specialists' worktrees or the original dirty feature checkout:
- UI: eda6885cd2e696f76633806ea580c83941e8cc39, provider cards and truthful fixed-package price label. Verified separate save controls, genuine ratings, provisional radius, category anchors, and mandatory customer-charge disclosure. Re-ran 38/38 combined rendered web, landing, comparison-loading and navigation/SEO tests on the pending integration tree. UI's four browser screenshots remain synthetic and owner approval/native journeys outstanding.
- Payments: 5c736821d3a07b86e07b1c6bba304cc69e33988d, unique bounded complete payout-credit evidence. Re-ran 15/15 direct matching tests on the staged integration tree, using existing dependencies read-only, explicit ts-jest transform path and no Jest cache. Initial transform lookup failed because backend dependencies are not installed in the integration workspace; corrected test invocation. This proves local fail-closed matching, not a bank receipt, live Stripe arrangement, actual fees or full reconciliation. No payment objects mutated.
- Engine: isolated worktree contains two uncommitted coverage implementation/test files. Specialist reports 227/227 tests; this is not independently replayed or integrated. Commit and handoff required, then unfiltered catalogue and full-address boundary work.

Remote git ls-remote confirms feature 659bd769f and main 285e8fd11 (21 main-only commits, 199 feature-only from merge base); current pending merge targets older bf3f01f47. Main-only parse5 security dependency delta remains outstanding. Two files remain unmerged: native authStore (15 conflict blocks) and knowledge source manifest (must review actual facts before regenerating). No full build, integrated CI, signed app, production deployment, live payment, migration or release. UI/Payments specialist commits are staged with the existing web redesign. Next Director checkpoint: reconcile auth initialization and OAuth/logout cleanup barrier in a bounded section, retain canonical actor/workspace invalidation and verification/deletion behavior, then resolve remaining auth conflicts and incorporate newer main. Only after semantic source review regenerate knowledge manifest and run integrated CI. No score inflation.


## 22 December - hourly director review, authentication initialization and payout verification

Verified original issue checklists #1047-1056 again. 34/48 accepted; 64.88095238% weighted (35.11904762 remaining). No full criterion newly accepted. PR #1061 remains draft/dirty. Remote feature 659bd769f and main 285e8fd11; pending original merge bf3f01f47. Preserve existing dirty feature checkout and staged work. Main security dependency delta still outstanding.

- Director: reconciled three further conflict blocks inside native authStore initializeAuth only (15 to 12 remaining; two original files still unmerged). Combined operation/identity revisions and auth/workspace generation checks; pause private work during transient failures, skip restricted password-recovery bootstrap, restrict role elevation to explicit OAuth with actor binding, retain complete business/membership metadata, and wait for unconfirmed-session local cleanup. Eight new extracted-method tests plus expiry/OAuth regression cases, 22/22 passed. These use synthetic dependencies and are not full-store, network or signed-device proof. AuthStore remains intentionally unmerged; local backup retained. Remaining login/signup/logout/refresh and subscriber semantics require reconciliation; do not release or claim private-scope acceptance until integrated tests pass.
- Payments: independently inspected efcef6eb37a2e40b8978f600aff923d46246b2a4, verified exact staged parent, applied its three scoped files to pending merge and independently ran 30/30 batch-verifier tests. Arithmetic, source binding, complete history and sandbox restrictions fail closed; 8830p manual debit offsets 8830p credit in 4405p automatic batch. No additional booking payout attributed. This is a synthetic replay, not live commercial/bank evidence.
- UI: latest recorded specialist run reports 55/55 synthetic native provider/card and category cases. Changes not yet committed; request full typecheck, signed-device/visual proof and scoped commit before integration. Existing reviewed web screenshot evidence and owner visual approval gate remain.
- Engine: latest recorded specialist run reports 425/425 tests for coverage, operating-base catalogue and quotation safeguards; no published scoped commit or independent replay yet. Request clean handoff and typecheck, plus actual routing data rights. Do not duplicate specialist edits.
- Next Director checkpoint: resolve login/signup/logout and canonical refresh/suspension subscription with cleanup and operation revisions, run both original suites, regenerate knowledge manifest only after source review, then incorporate newer main and run full integration. Payment specialist to address retained-fee overlap and actual Connect fees; UI and Engine to publish reviewable scoped commits. No production deployment, paid activation, actual payment/refund, migration or store release.


## 22 December 2026, 17:00 UK - director review of engine and adjustment evidence

Original acceptance counts verified directly from issues #1047-1056: 3/5, 6/6, 4/6, 4/5, 7/7, 4/7, 0/2, 3/4, 3/6. The separate #1051 dashboard addendum and procedural constraints are not additional weighted criteria. Exact weighted acceptance remains 64.88095238% (34/48); 35.11904762 points remaining. Main 285e8fd11 and feature 659bd769f independently confirmed via ls-remote. Pending merge still targets bf3f01f47, with two files unmerged; 12 native auth conflict blocks and knowledge fingerprints remain. Do not release.

- Engine commit 5db2a35a468886b23eced94a5e6ef7c776eb7914: reviewed valid approved operating-base stamp, UK coordinate/accuracy bounds, valid postcode/radius, and fail-closed catalogue/quotation admission. Existing obligations unaffected. Applied six exact-parent files to Director integration index. Specialist 507 tests are not independently counted.
- Payments commit 87a9349d8f25df349cf73feba6c766c971a48039: reviewed immutable original balance-transaction binding and duplicate movement guard, including actual caller contract supplying balanceTransactionId. Applied five exact-parent files to Director integration index. Specialist 108 tests are not independently counted.
- Independently ran 13 affected unit suites, 436/436 tests passed, no skips; read-only existing backend dependencies, explicit temporary Jest config and no cache. Initial inline JSON config failed to parse; corrected via config file. First execution passed 262 tests but requested one nonexistent spec; corrected selection to actual fee evidence, provider-fee, discovery, road-routing and payout matching specs. Final run supersedes those results. No real network, database or live commercial acceptance inferred.
- UI specialist reports 132/132 regression cases; remote branch remains eda6885cd, with new native work not yet handed over as a commit. Preserve the isolated UI workspace; require final typecheck, scoped commit and signed-device evidence. Premium visual quality remains mandatory.
- Next bounded Director milestone: reconcile native login/signup/logout identity and workspace generation guards, then remaining subscription and OAuth conflicts and latest main security delta. Review knowledge manifest semantically after all sources settle. Engine: continue immutable full-address quotation consistency and verify contractual Maps retention rights. Payments: cumulative reversals and fee credits; actual Stripe Connect terms and bank payout evidence outstanding. UI: commit native provider cards and continue comparison/booking visual parity. No new criterion credited, no production activation, migration, store release, paid action or live funds.

## 22 December 2026, 18:00 UK - director review of all three specialist handovers

Re-read original issues #1047-1056, 19 December work brief, master register and feature progress document. Scored acceptance counts 3/5, 6/6, 4/6, 4/5, 7/7, 4/7, 0/2, 3/4, 3/6; sum 34/48. Exact weighting 64.88095238% / 35.11904762% remaining. No additional whole criterion accepted. PR #1061 remains open and not mergeable. Actual remote main 285e8fd11, feature 659bd769f; pending integration merge still targets bf3f01f47. Preserve original feature checkout and separate specialist worktrees.

All three specialists' latest runs recorded completed. Independently reviewed exact commit patches, verified every changed file's parent blob against the pending index and previous reviewed branch, then applied all 14 files without modifying unrelated files or specialist workspaces.
- UI 86acc140c78e82d2608db09cca91f4b66e58cf80: native navy identity panel, published vs estimated amounts, valid inspection price ranges and strict rating/verification claims. Independently passed 30 web and 59 native rendered regression cases; signed devices and owner visual approval remain outstanding.
- Engine 5dd4f36acd4c693fa03d5a4efc31f070ee60e2f9: reject contradictory place IDs/postcodes before requesting distance; same-postcode aliases remain valid and request-scoped map is disposed.
- Payments e1f0b5ad8bd88ec09a9a06b155e63ba6c74e4a7d: reject reused historical refund approval identity and exchange-converted reversal credits. Sandbox reconciliation only, not actual live deductions.
- Independent backend rerun: six suites (road routing/current Routes, base pricing/radius, adjustment review and sandbox customer refund), 224/224 passed. Existing read-only dependencies and isolated temporary Jest config, no cache or external requests. Together with the separate web/native runs: 313 executed checks, no skips/failures. No full typecheck/build/CI or signed-device proof. React test renderer and isolatedModules deprecation warnings remain.
- Director inspected native login conflicts and drafted a bounded reconciliation, but the remote edit request was blocked by the tool safety check; no auth edit or test was executed. Do not represent it as resolved. Switched to the independently safe specialist integration above. Twelve auth conflict markers and knowledge manifest remain unresolved.
- Commercial release gate: Stripe publishes separate Connect pricing models (https://stripe.com/gb/connect/pricing) and its pricing page states that Connect users may not pass dispute fees to connected accounts (https://stripe.com/gb/pricing). CarMazium-specific agreement, fee payer and permitted liability must be verified; preserve owner decisions without activating conflicting deductions or treating public rates as contracted. Payments to pursue evidence and fail-closed commercial guard, no live funds. Engine to verify immutable route endpoints and contract-specific retention rights. UI to continue comparison/booking design, including native parity and real device evidence.
- Next Director milestone: finish safe auth method reconciliation via reviewed normal development workflow, latest main security dependency reconciliation and knowledge-source review; run integrated tests. No production deployment, payment or store action. Do not claim completion credit for local review checkpoints.
