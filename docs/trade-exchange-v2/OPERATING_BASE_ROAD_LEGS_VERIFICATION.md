# Approved operating-base road legs — 5 December 2026

This is a backend routing primitive, verified in the development worktree based on `807e34951c57db357ab068674b9d9b7b34f88de1`. It does not enable depot pricing, publish providers, integrate catalogue comparison or complete a compound acceptance criterion. The weighted register is unchanged.

## Implemented contract

`MarketplaceRoutingRequest.approvedBaseRoute(base, property, leg)` accepts an internal approved-base snapshot and a full-property endpoint minted by the same request context. It supports `BASE_TO_COLLECTION` and `DESTINATION_TO_BASE` independently; reversing a journey makes a separate road request and never assumes equal mileage or zero distance. Missing, cloned, forged and foreign-context property objects are rejected. The base identity, positive revision, finite UK-bounded coordinates and reported accuracy are validated and copied before asynchronous work. The caller must obtain current authority from the existing base resolver and recheck it before committing a quotation; this adapter cannot certify current approval itself.

The existing Google Routes and legacy Distance Matrix adapters accept the private first-party base coordinates and the verified property's place ID. Returned fields are only `leg`, `distanceMillimetres`, `source`, `attribution` and `precision: ADDRESS_ESTIMATE`. No base identity, source revision, coordinates, address, place ID or raw response is returned or persisted. Existing customer route responses retain their six-field contract.

Identical pending, successful and failed directed legs are reused within one explicit request. Each unique outbound request reserves the existing shared quota once; failures do not trigger paid retries or fallback. Base authority revisions remain distinct. Disposal clears the request maps, prevents network dispatch after a pending quota wait and rejects late results. The same lifetime guard now covers property geocoding and both customer-route adapters, including one parallel property failure disposing the owner while another lookup is waiting.

## Bound and integration prerequisite

One context permits at most **32 distinct operating-base legs**, alongside the existing 16-geocoded-endpoint bound. Exceeding this limit fails explicitly before another route request. A future comparison consumer must preflight the complete required route set and provide a clear refinement/error or a separately designed bounded batch/matrix strategy. It must never price only the first 32 legs, omit otherwise eligible providers or rank a truncated subset. This primitive does not establish the full 500-candidate comparison contract.

## Verification

The final focused run passed **217 tests in five suites**, including **57 new base-leg/lifetime cases**. The other suites contributed 25 radius, 35 comparison, 61 existing road-routing and 39 current-Routes cases; these counts are included in 217, not additional totals. Backend TypeScript and scoped `git diff --check` passed. Tests used synthetic Google responses and quota adapters; **no Google network calls, keys, account changes or chargeable API activity were initiated**.

Coverage includes both directed adapter requests and unequal distances; exact quota reuse; invalid/NaN/out-of-bound base data; request-owned property identity; in-flight base mutation; failed-promise reuse; quota rejection; 32-leg failure; malformed/fallback/ambiguous upstream responses; private-data redaction; and disposal before dispatch and after in-flight completion. Seven lifetime races cover geocoding, parallel failure, current/legacy customer routing and the legacy postcode path.

Reproduce from `backend`:

```sh
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/services/marketplace-base-road-routing.spec.ts src/services/marketplace-road-routing.spec.ts src/services/marketplace-current-routes.spec.ts src/services/marketplace-comparison.spec.ts src/services/marketplace-base-radius.spec.ts
node node_modules/typescript/bin/tsc --noEmit
```

## Provider contract reviewed

Official Google documentation was checked on 5 December 2026:

- [Routes locations](https://developers.google.com/maps/documentation/routes/specify_location) and [Waypoint schema](https://developers.google.com/maps/documentation/routes/reference/rest/v2/Waypoint): coordinate and place-ID waypoints can be combined; coordinates use `location.latLng`.
- [Distance Matrix request/response](https://developers.google.com/maps/documentation/distance-matrix/distance-matrix): coordinates use comma-separated latitude/longitude without spaces; place IDs use the `place_id:` prefix.

Both APIs may snap coordinates to a nearby road. This remains an estimate, not proof of a property's vehicle-access point. Existing API enablement, data-retention/licensing, commercial and release gates are unchanged. No production deployment, migration, marketplace/payment activation or store release occurred.
