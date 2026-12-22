# Marketplace Engine - 22 December 2026

Source parent: 659bd769f6e99d20a49516fd96054efd24647fae. Stream branch work/tradexchange-marketplace-engine, isolated Engine workspace. Issues #1049/#1050/#1052. Two previous local checkpoints consolidated into a single scoped handoff; no other stream's worktrees modified. Planned checkpoint: 1 point (not acceptance credit).

## Implementation and observed regression evidence

- Provisional radius matching now requires a syntactically valid UK postcode, safe integer radius 1-1000 miles, and valid approved-base authority and coordinate snapshot. A matching private stamp alone is not sufficient. The coordinate and accuracy ranges match the existing business operating-base capture contract.
- Catalogue eligibility applies the same validation for radius or provider-base-leg pricing, including unfiltered catalogue and comparison, and enforces business identity. Invalid evidence is rejected before mocked property/road-routing work or quotation persistence. A same-revision snapshot that becomes invalid during full-address calculation fails closed on the post-routing recheck.
- Existing accepted obligations and non-radius/independent services remain unaffected. No coordinates or private evidence added to public quotation details. No schema, flags, commercial split, auth or payment contract changes.
- Earlier two worktree runs reported 227 and 425 focused tests; this run independently reran the ten named suites below against the combined current code. 507/507 tests passed, zero skips, 10/10 suites. Full backend TypeScript no-emit check passed using the existing dependency installation read-only; no install or generation. No database, external service or actual credential requests.

## Exact reproduction (backend working directory)

node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false

node node_modules/jest/bin/jest.js --runInBand --no-cache --runTestsByPath src/services/marketplace-operating-base-coverage.spec.ts src/services/marketplace-base-radius.spec.ts src/services/marketplace-base-pricing.spec.ts src/services/marketplace-catalogue.spec.ts src/services/marketplace-comparison.spec.ts src/services/marketplace-coverage.spec.ts src/services/marketplace-road-routing.spec.ts src/services/marketplace-base-road-routing.spec.ts src/services/marketplace-base-matrix-routing.spec.ts src/services/marketplace-routing-budget.service.spec.ts

NODE_ENV=test; NODE_PATH points to backend/node_modules. All route and authority responses synthetic. These counts supersede earlier focused counts for this selected run and are not additive.

## Acceptance / handoff

Fresh original issue checklists #1047-1056: 34/48, weighted 64.88095238%; 35.11904762 remaining. Exclude procedural no-activation/no-compile-credit lines and P2. #1049 4/6, #1050 4/5, #1052 4/7 unchanged. No new full acceptance proposed. Director owns integration, common CI and knowledge manifest; independently review these changes and include the new test in applicable CI coverage, rerun affected suites and perform the semantic source check before regenerating any fingerprints. Neither the shared workflow nor manifest is edited here.

Google Routes policy checked again 22 December: https://developers.google.com/maps/documentation/routes/policies and https://developers.google.com/maps/documentation/routes/usage-and-billing. Storage restrictions and field-specific exceptions remain; no evidence here establishes CarMazium-specific distance retention/licensing or cost approval. No actual routing API calls, new charges, live provider checks, payments, production migrations, deployments or store changes.

Next small checkpoint: audit the full-address immutable quotation boundary for stale or inconsistent property/route snapshots, extend synthetic fail-closed coverage where appropriate, then hand off independent integrated regression evidence. Real eligibility, permitted route retention, complete signed-device journeys and cancellation/completion acceptance remain outstanding.

## Increment 4 - 22 December 2026 (17:30 UK)

Source parent: 5db2a35a468886b23eced94a5e6ef7c776eb7914; latest Director reviewed checkpoint eee7dd73. Planned 0.5-point sub-checkpoint; no formal acceptance credit.

Both full-address adapters and the current Routes postcode adapter previously accepted contradictory geocodes assigning one place ID to two different normalized postcodes. Three new negative regressions demonstrated the error before implementation (3 failed / 101 passed). The bounded operation-local identity map now rejects the contradiction, ends the request context, clears temporary data and aborts further routing work. Same-postcode aliases remain valid and still require actual route evidence. No persistent place ID storage, new provider contract, schema or fee change. Two old mocks accidentally reused the same ID for different postcodes; corrected IDs without changing their assertions. Final offline regression: 522/522 across 9 suites, no skips. Full backend TypeScript no-emit exited 0 on implementation (before the two fixture-only string corrections). Scoped diff check passed. All external responses synthetic, no real paid routing or writes to production.

Reproduction: from backend, NODE_ENV=test and NODE_PATH=backend/node_modules, use node node_modules/jest/bin/jest.js --runInBand --no-cache --runTestsByPath with src/services/marketplace-road-routing.spec.ts, marketplace-current-routes.spec.ts, marketplace-base-road-routing.spec.ts, marketplace-base-matrix-routing.spec.ts, marketplace-catalogue.spec.ts, marketplace-base-pricing.spec.ts, marketplace-base-radius.spec.ts, marketplace-comparison.spec.ts, marketplace-routing-budget.service.spec.ts (each under src/services/). Typecheck: node node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false.

Original weights and latest Director register remain 34/48, 64.88095238%, 35.11904762 remaining; #1049 4/6, #1050 4/5, #1052 4/7. Director alone accepts whole criteria and integrates. Current public Routes terms and usage/billing rechecked on 22 Dec (https://cloud.google.com/maps-platform/terms/maps-service-terms and https://developers.google.com/maps/documentation/routes/usage-and-billing). Coordinate caching exception is not proof of the actual account's durable road-distance retention rights. No activation or additional cost authorized. Next: verify immutable quotation persistence against inconsistent route responses at the catalogue boundary, including route precision and endpoint binding; coordinate any shared contract change before implementation. No production or store changes.
