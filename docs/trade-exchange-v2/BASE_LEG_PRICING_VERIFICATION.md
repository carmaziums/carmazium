# Approved-base provider-leg pricing consumer

This opt-in code prerequisite adds server-derived BASE_TO_COLLECTION and DESTINATION_TO_BASE road distances to the existing transport mileage calculation. It does not activate production, grant durable route-data rights, settle Northern Ireland licensing, or award external acceptance credit.

## Activation and supported prices

Only the exact string `TRADEXCHANGE_BASE_LEG_PRICING_ENABLED=true` enables provider-leg pricing. It is separate from `TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED`; both default off. A provider-leg service needs a current approved operating base even when its coverage is UK_NATIONWIDE or postcode-based. Radius coverage independently requires its own switch and exact property coverage checks.

Only transport MILEAGE, TIERED_MILEAGE and BANDED_MILEAGE rules can use provider legs. Fixed rules still require an empty billable-leg list under the existing validator. Hourly pricing and inspection provider legs remain unsupported; this change invents no billable duration.

Publication, readiness and new provider-leg quotations require the approved base and valid ROUTES matrix configuration. An enabled transport comparison checks matrix configuration and resolver availability before eligibility filtering, so a configuration fault fails the whole query instead of hiding priced providers. Whole-business KYC, capability, publication, service availability and existing admission checks remain independent.

## Complete comparisons and exact quotations

Comparison keeps the existing 500-candidate bound and resolves current approved bases in batches of at most 100, before pagination. It groups exact business/submission/revision bindings and unions their configured provider legs. One request-context matrix plan covers every eligible priced base; it never truncates to the first 32 providers. The routing adapter deduplicates physical directed requests and reserves the complete plan of at most 1,000 matrix elements before either of its at most two matrix calls.

All result indices, requested legs, precision and bounded distances are validated before per-offer arithmetic. A missing/failed matrix result fails the entire comparison. After routing, one fresh batched candidate/base read must still contain every priced base with the same binding. Withdrawal, source changes, ABA restoration or a newly approved replacement aborts the entire comparison. Read-only comparisons do not lock hundreds of businesses. Global price ordering and pagination happen only after these checks; the existing disclosed handling of an invalid per-offer arithmetic result is unchanged.

Postcode comparisons are explicitly POSTCODE_ESTIMATE. Property quotations require both full transport addresses, verify the endpoints in one routing context, and obtain each configured directed provider leg through approvedBaseRoute. The same pricing-context builder supplies comparison and quotation with the customer leg, provider legs and server-selected adjustments. Caller-selected mileage, coordinates and route legs are rejected.

## Authority, privacy and accepted work

The quotation copies the private `{businessId, submissionId, revision}` stamp before routing. The current base is checked again under the existing canonical locks before insertion, a new hold and hold conversion. Missing historical stamps fail closed for new nationwide provider-leg admissions as well as radius-dependent admissions. Monotonic source revisions prevent an old approval from reviving after an address/proof changes and is restored.

Request-local property coordinates and place IDs are disposed and never included in persisted price contexts. Approved-base coordinates, proof information and internal stamps are absent from public comparison/quotation responses. Saved price contexts contain only measured road-leg distances and the existing pricing facts. Existing explicit public allowlists remain in force.

Accepted-booking recovery, access and confirmation continue after base withdrawal or either feature switch is disabled. They bypass only the new base/activation admission requirements and retain the existing core eligibility checks. No reservation or booking service edits were needed.

## Quota and release prerequisites

The companion routing/budget changes provide the full matrix reservation and shared request deadline; see OPERATING_BASE_MATRIX_VERIFICATION.md. `TRADEXCHANGE_ROUTING_DAILY_REQUEST_LIMIT` counts one unit per geocode/ordinary route attempt and one per matrix element. `TRADEXCHANGE_ROUTING_MATRIX_ELEMENTS_PER_MINUTE` is a separate required matrix limit (strict integer 1–3,000); unset or invalid configuration disables matrix readiness. A request must fit the complete atomic reservation; partial comparisons are never substituted. These reserved-time limits do not certify Google's project quota, other project traffic, arrival timestamps, billing or a GBP spend ceiling.

Install the reviewed operating-base phase-one and withdrawal migrations before deploying the corresponding Prisma/backend code. Keep activation and durable route-snapshot approval off until the remaining release/rights gates and actual project quota have been checked. This work made no production migration, deployment, live Google request, feature activation, payment, or normal-app host change.

## Recorded verification — 5 December 2026

| Check | Result |
| --- | --- |
| New provider-leg plus existing radius/catalogue/comparison unit suites | 172 passed, four suites, exit 0 |
| New nationwide provider-leg PostgreSQL suite | 22 passed, exit 0 |
| Backend TypeScript after all consumer tests | exit 0 |
| Owned source diff check | clean |

The tests cover all 500 candidates before ordering, shared-base leg deduplication, incomplete/failed matrices, strict flags/configuration, comparison and quotation parity, privacy, full-property requirements and independent radius activation. Financial parity includes tiered and banded pricing crossing a 60-mile threshold at 80 aggregate billable miles, a £7 base, £140 minimum, £10 included charge and automatic 10% discount; exact comparison/quotation totals are £126 and £159.30.

PostgreSQL cases use actual approved-base records and cover withdrawal, source change, ABA and newly approved replacement during matrices or quotation routing; hold and conversion rejection; independent KYC; missing historical stamps; and accepted-booking recovery after withdrawal/flag-off. Routing is synthetic throughout.

The exact owned disposable database `carmazium_damage_qa_base_pricing_20261205` was removed after a zero-active-connection check, without forced disconnection; a database-catalogue check confirmed removal. The source template and normal-app database were unchanged. Acceptance-register percentages remain unchanged.
