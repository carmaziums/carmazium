# Operating-base radius coverage consumer

This code prerequisite connects the private approved operating-base authority to BASE_RADIUS coverage. It does not activate production, approve durable road-distance storage rights, resolve Northern Ireland licensing, or complete a physical-device or commercial acceptance gate.

## Activation and browsing

Only the exact string `TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED=true` activates this consumer. Missing configuration, boolean true, or a missing approved-base resolver fails closed. The owner/admin `radiusCoverageEnabled` response reports this global switch only; base approval, service publication, whole-business KYC, capability, payout and all existing eligibility requirements remain separate.

Catalogue candidates include BASE_RADIUS postcode comparisons provisionally. A discovery postcode centroid is never treated as a verified depot or used to exclude a radius candidate. Approved bases are resolved before pagination in batches of at most 100 businesses; the existing 500-candidate bound limits this to five resolver calls. Public web/native comparison cards disclose that full service addresses are still required.

## Exact addresses and admission

A saved radius-dependent quotation verifies the complete collection and destination property addresses independently against the currently approved base. Inspection verifies collection only. One routing request context shares pending geocodes with the customer-leg route, then is disposed in a finally block. Property points and place IDs are request-local. This consumer adds no base-to-customer pricing leg.

The quotation stores only the private authority stamp `{businessId, submissionId, revision}`. It contains no coordinates, private evidence or addresses. The stamp is checked against the current approved base after routing under canonical business/KYC locks, again before a new hold and before hold conversion. Withdrawal, source changes, a newer submission or a missing historical stamp prevents new admission. Whole-business KYC is checked independently of operating-base approval.

An explicit public quotation-details allowlist preserves collection/destination postcodes and addresses, vehicle type/condition, package, preferred date, precision and the customer's purchase workspace. It removes internal stamps and unknown fields. Provider cards, reservation responses and booking responses also use explicit public mappings.

Existing accepted jobs, their access and lifecycle continue to use the existing eligibility contract. Base withdrawal or the radius flag being disabled does not retroactively alter an accepted obligation. Idempotent booking recovery occurs before new-admission base checks.

## Concurrent edits

The catalogue retains all five authority locks and canonical identity recapture. KYC and business locks use NOWAIT to avoid wait cycles with source-revision triggers and other admission paths. A concurrent edit intentionally returns a controlled 409 and rolls back the whole transaction. The caller can retry against the committed current state; there is no retry inside a partially locked transaction.

The integration regression checks the controlled 409 while the conflicting writer is still held, zero quotation/hold/publication admission writes, and rejection against the committed invalid eligibility or consumed capacity after release.

## Verification scope

- `marketplace-base-radius.spec.ts`: independent endpoint coverage, feature/resolver failure, batching, stamps, public privacy and existing-booking compatibility.
- `marketplace-base-radius.integration.spec.ts`: 11 PostgreSQL cases using actual base approval/withdrawal and source invalidation, including changes during routing, before hold and before conversion, independent KYC, historical missing stamps and accepted-booking recovery.
- `marketplace-offerings.integration.spec.ts`: full existing PostgreSQL regression, including the five updated bounded NOWAIT scenarios.
- `business-operating-base.service.spec.ts`: strict flag disclosure and backwards-compatible two-argument construction.
- `test-marketplace-radius-disclosure.test.mjs`: web/native notice plus absent/false field compatibility.

All routing fixtures are synthetic. Live payment network tests and production feature switches remain disabled. These tests support code correctness; they do not award external acceptance credit.

## Schema and release ordering

Install both reviewed operating-base migrations before deploying the backend that includes the Prisma operatingBaseRevision field and radius consumer: `20261205040000_business_operating_base_phase_one`, then `20261205050000_business_operating_base_withdrawal`. Feature-off alone does not make a missing schema compatible. CI also installs these before the PostgreSQL consumer regressions. Disposable local clones must perform this preflight before running the older marketplace suite; relying on Jest suite order is unsafe.

The monotonically increasing source revision prevents ABA revival: changing an address or proof and then restoring its previous text cannot make an old approved submission or quotation authoritative again. Immutable explicit withdrawal records invalidate new admission without rewriting review history.

No production deployment, migration, feature activation or runtime-host restart was performed by this verification work. Existing acceptance-register percentages remain unchanged.

## Recorded verification — 5 December 2026

| Check | Result |
| --- | --- |
| Consumer/catalogue/comparison/staff-boundary unit suites | 150 passed, 4 suites, exit 0 |
| Operating-base authority and strict global flag unit suite | 57 passed, exit 0 |
| Full marketplace PostgreSQL regression | 148 passed |
| New radius PostgreSQL regression | 11 passed |
| Combined PostgreSQL command on fresh preflighted owned clone | 159 passed, 13 opt-in network cases skipped, 2 suites, exit 0 |
| Web/native radius disclosure plus existing comparison renderer tests | 17 passed, exit 0 |
| Backend TypeScript compiler after the payment test nullability correction | exit 0 |
| Read-only peer review | no new consumer blocker reported |

The earlier CI failures in four concurrent eligibility/publication tests and the legacy last-capacity test expected blocking waits. Their assertions now test the intended NOWAIT contract: a bounded controlled 409 before releasing the conflicting transaction, no admission writes, then rejection against committed invalid eligibility or consumed capacity.

An initial local combined run exposed a test-clone setup-order problem: the legacy suite ran before the radius suite installed the base schema. The clone was recreated, both reviewed base migrations were installed first, and the complete combined run above passed. This did not require a production-code workaround.

Both owned disposable radius databases (`carmazium_damage_qa_base_radius_20261205` and `carmazium_damage_qa_radius_regression_20261205`) were removed after checking for zero active connections, without forced disconnection. A separate read-only catalogue query confirmed neither database remained. The source template and normal-app runtime database were not changed.
