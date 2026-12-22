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
