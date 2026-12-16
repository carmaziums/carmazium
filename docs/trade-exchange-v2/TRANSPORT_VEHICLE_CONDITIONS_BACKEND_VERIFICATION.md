# Transport vehicle condition backend verification

Date: 5 December 2026. Local engineering evidence only; no acceptance weighting changed.

## Behavior and authority

A transport offering may declare `transportVehicleConditions: { version: 1, supported: [...] }` using a nonempty unique subset of RUNNING, NON_RUNNING and DAMAGED. An absent field remains legacy RUNNING-only without rewriting saved JSON. Null, malformed, duplicate, unknown-version and unknown-condition declarations fail closed. Inspection rejects the field. Owner-only immutable revision saves and existing service verification/insurance gates remain authoritative; this declaration does not certify equipment or infer any surcharge.

Shared defaults and explicit category overrides use the same strict contract. Provider cards disclose normalized support for transport and omit it for inspection. Customer vehicle condition remains an immutable quotation fact; caller-selected charges or discounts are still rejected.

SQL filters support before the 500-candidate limit and discovery selection, then JavaScript rechecks eligibility before global price ordering/pagination. Unsupported providers do not consume paid routing requests. Comparison rechecks current support after routing. Quote insertion, availability, holds and booking conversion recheck the stored condition against the locked current publication. Fixed-price readiness tests every declared vehicle-type × condition combination using the existing adjustment calculator.

A later support withdrawal does not rewrite a quotation, offering revision, vehicle notes or an existing booking obligation. Existing booking retry/confirmation continues through the historical revision path with existing verification checks. New admission against a replaced publication fails.

## Verification

- 237/237 unit tests across seven suites; the new condition suite has 24 cases.
- 5/5 targeted PostgreSQL cases, then the two full PostgreSQL suites: 171/171 executed cases passed; 14 pre-existing external-service opt-in cases remained skipped.
- PostgreSQL evidence covers malformed JSON SQL parity, 526 providers with condition filtering before the cap and all 25 eligible prices globally ordered across pages, owner-only shared defaults/overrides, and both NON_RUNNING and DAMAGED quote → hold → booking flows after support withdrawal.
- Existing catalogue locking tests retain their original shared/exclusive modes and now supply the realistic immutable RUNNING quotation fact.
- Backend TypeScript check and scoped `git diff --check` passed.
- Independent backend source/test review found no blocker.

The detailed sanitized record and SHA-256 source hashes are in [transport-vehicle-conditions-backend-local.json](evidence/transport-vehicle-conditions-backend-local.json).

## Isolation and limits

Tests used the exact local schema-only clone `carmazium_damage_qa_radius_regression_20261205`, initially empty. The read-only source stayed at 5,443 users / 1,805 service jobs. The owned clone was dropped and all condition-task temporary helpers, dumps and logs were removed after verification. No Google, Stripe, private-storage or deployment request was made; routing/payment transports were mocked, and live opt-in tests were not enabled.

There is no Prisma schema or migration change, flag activation, native/API reload, production deployment or normal-device acceptance in this evidence. Provider/client controls have a separate frontend verification note. Commercial fee allocation, hourly duration policy and external release gates remain outside this change.

## Backend files

- `backend/src/services/marketplace-vehicle-conditions.ts`
- `backend/src/services/marketplace-vehicle-conditions.spec.ts`
- `backend/src/services/marketplace-offering-config.ts`
- `backend/src/services/marketplace-catalogue-filters.ts`
- `backend/src/services/marketplace-catalogue.service.ts`
- `backend/src/services/marketplace-catalogue.controller.ts`
- `backend/src/services/marketplace-comparison.spec.ts`
- `backend/src/services/marketplace-base-radius.spec.ts`
- `backend/src/services/marketplace-base-pricing.spec.ts`
- `backend/src/services/marketplace-catalogue-locking.integration.spec.ts`
- `backend/src/services/marketplace-offerings.integration.spec.ts`
