# Staff privacy, automatic adjustments and routing limits — 5 December 2026

Continues draft [PR #1061](https://github.com/carmaziums/carmazium/pull/1061) from `4942e3f199a8f9edc272d6340f67995650be218c`. These changes do not close an incomplete compound acceptance criterion or activate production. The existing weighted register remains 60.21%.

## Staff purchase boundaries and chat

A service-purchase permission grants access to an explicitly selected business's service purchases. It does not prove that an owner's vehicle purchase belongs to that business. Auction, accepted-offer and listing source rows currently have no immutable business assignment. New delegated source-context and source-linked booking requests therefore fail before private source reads or booking writes. The owner can arrange those services. Standalone business bookings and previously created business-scoped bookings retain their existing permission checks. The same boundary is checked in legacy auction-service entry points.

New paid-service chat rooms now discover candidate users only from the canonical provider and immutable customer purchase business. Every connected socket must pass current access checks in its own workspace before joining and again before receiving a personalized room update. Room creation/recovery awaits subscription. Candidate membership alone never grants access.

The loopback Socket.IO/PostgreSQL test uses real chat service/gateway and current database grants, with synthetic token verification. Five connected clients cover authorized business, Personal, unrelated business and revoked access. The authorized client receives the new room and first message without reconnecting; room/message retries are idempotent; subsequent revocation prevents delivery and removes membership. This is a single-server transport test; adapter-backed multi-instance behavior has focused unit coverage, not a real multi-server acceptance claim.

## Explicit automatic price adjustments

Provider-owned supplements and discounts require explicit, versioned applicability before automatic selection. Supported predicates are always, vehicle type and vehicle condition, with all supplied fields required to match. Every adjustment needs exactly one binding. Unknown/duplicate IDs, missing facts and caller-selected adjustments are rejected; legacy advanced drafts are not silently migrated.

The service facts are validated customer declarations, not independently verified vehicle classification. Comparison and quotation use the same resolver. Determinably invalid fixed prices fail readiness; dynamic unpriceable offers are isolated from valid neighbors and disclosed in comparison. Explicit quotation failure writes no snapshot. The immutable quotation retains the accepted facts, complete rule and selected adjustments. Existing penny arithmetic, minimum ordering, provider tax and 9%/91% allocation remain unchanged. Hourly pricing, provider-base/return route legs, verified radius coverage and non-running capability remain separate work.

## Shared routing request limit

`TRADEXCHANGE_ROUTING_DAILY_REQUEST_LIMIT` is an explicit canonical integer from 1 to 1,000,000; it has no default. Enabled road routing also requires valid existing `REDIS_URL` configuration. A shared Redis counter reserves one request before every potentially billable geocode, Distance Matrix or Routes request. It uses Redis server time and UTC days, one fixed key, atomic increments and the lowest configured cap seen that day. Increasing the cap does not reset same-day usage. Missing, corrupt, unavailable or exhausted budget state prevents the network request. Uncertain upstream attempts are not refunded and there is no local fallback.

This limits Trade Exchange API request attempts; it is not a monetary ceiling and does not cover other Google consumers. Production acceptance still requires durable Redis with no eviction or key clearing, provider-side quotas, monitoring and actual billing reconciliation. The quota does not grant rights to retain route content or enable production routing.

CI uses an isolated Redis container and the guarded opt-in suite. It does not contact production Redis or Google.

## Verification and limits

- Chat subscription unit/regression run: 85 passed across four suites.
- Real PostgreSQL/loopback chat run: 19 passed, including delivery, isolation, retry and revocation. Its disposable clone was removed.
- Staff purchase source/legacy regression run: 90 passed across five suites, including 28 new cases.
- Real local HTTP/PostgreSQL marketplace suite: 148 passed; 12 external-network cases intentionally skipped. Four new HTTP cases cover grants, Personal privacy, revocation and legacy source routes. Its disposable clone was removed.
- Pricing/configuration/comparison regression run: 223 passed across six suites; backend TypeScript passed.
- Routing quota unit/adapter run: 47 passed. Ten guarded real Redis cases are included in backend CI with a disposable Redis service; local Redis was unavailable.
- Provider editor: 19 helper/rendered tests passed; web TypeScript and generated native contract parity passed. Actual Chrome controls and 390px light, 320px dark at 130% text, and 1440px layouts were checked. See [editor evidence](PRICING_APPLICABILITY_EDITOR_VERIFICATION.md).
- Customer web/native price breakdowns and related flow tests: 104 passed, including 20 new cases. Web and native TypeScript passed; actual normal-app screenshot acceptance remains separate.
- Final candidate CI results are linked from PR #1061; local scoped tests are not a substitute for that check.

HTTP staff identities are synthetic local sessions through actual authentication/guards/workspace middleware. Routing and Stripe responses in those new tests are synthetic. They do not replace actual account sign-in, normal web/native continuity, external Stripe delivery or commercial approval.

No production migration, deployment, store submission, live booking/payment activation, fee deduction or historical record rewrite is part of this change. The [remaining acceptance map](REMAINING_ACCEPTANCE_2026-12-05.md) records unresolved pricing/geography, commercial, payout, native and release work. The user's Android emulator authorization is the accepted Android test environment; a physical Android phone is not a mandatory prerequisite.
