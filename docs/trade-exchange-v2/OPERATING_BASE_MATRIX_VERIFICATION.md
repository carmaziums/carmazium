# Operating-base matrix routing verification

Verified 5 December 2026. This records the routing primitive and mocked contract checks only. It does not establish catalogue integration, live Google acceptance, publication readiness, commercial approval or release acceptance.

## Contract and bounds

`MarketplaceRoutingRequest.approvedBasePostcodeRoutes(requests, collectionPostcode, destinationPostcode)` accepts one complete plan containing at most 500 approved-base snapshots and explicit base-to-collection / destination-to-base directions. It validates and copies all inputs before asynchronous work. It requests at most 500 coordinate origins against one collection postcode place ID, and one destination postcode place ID against at most 500 coordinate destinations. Physical duplicates are deduplicated per direction; original input indices and requested leg order are retained. There is no quadratic matrix or first-32 truncation.

One context permits at most two matrix HTTP requests and 1,000 directed elements. Identical pending or settled plans reuse their result; a different plan in that context is rejected. Every requested element must validate before any result returns. The parser maps unordered indices, handles omitted protocol zero values, requires ROUTE_EXISTS, and rejects status failures, fallback, missing/duplicate/out-of-range elements and invalid distances. Failures reject the whole batch.

Results contain only index, directed distance, source, attribution and POSTCODE_ESTIMATE precision. Raw coordinates, place IDs, base authority and upstream bodies remain in request memory. Postcode endpoint resolution is shared with the customer route but never grants full-property authority. The existing full-property `approvedBaseRoute` method and six-field customer route DTO remain unchanged. Callers still own fresh base approval/revision checks before admission.

## Quota and lifetime

`assertBaseMatrixReady()` checks local ROUTES/HTTP/budget configuration without I/O. Matrix routing requires the shared budget's `assertMatrixConfigured()` and `reserveMatrixElements(total)`. One reservation covers every deduplicated element before either matrix dispatch; matrix HTTP calls do not increment ordinary request quota again. Geocodes and the customer route still consume one unit each. A comparison with 500 distinct bases, both directions and a shared customer route uses at most 1,003 daily units through five HTTP requests. These are conservative quota units, not a monetary price.

There is no automatic retry, refund of uncertain reservations, adapter fallback or persistent cache. All operations share a 25-second request deadline. Per-HTTP timeouts are bounded by five seconds and the remaining deadline. Disposal, deadline expiry and matrix failure abort the shared HTTP signal, clear request caches, reject pending callers and prevent later quota completions from dispatching new traffic. Already dispatched upstream work may remain billable.

## Verification

All 234 tests passed across four routing suites: 77 matrix cases, 57 approved-property/base cases, 61 existing road cases and 39 current Routes cases. Backend TypeScript checking exited 0. The only existing-test changes add the expected AbortSignal to exact HTTP-config assertions.

Coverage includes the full 500 + 500 directed-element plan, unequal directions, deduplication, original index mapping, endpoint sharing, privacy, immutable results, invalid configuration/inputs, protocol defaults, incomplete/error responses, single quota reservation, failed promise reuse, queued and in-flight disposal races, cancellation signals, and the shared deadline. All Google traffic was mocked. No API key, activation flag, production setting or release state changed.

Sanitized local evidence: `base-matrix-routing-20261205.json`, `base-matrix-routing-20261205.log`, and `base-matrix-routing-tsc-20261205.log` in the task's existing temporary evidence directory. Complete consumer ranking, fresh authority rechecks, actual project quotas, routing-content retention approval and live cost validation remain separate acceptance work.

## Official API references

- [ComputeRouteMatrix REST contract](https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRouteMatrix): endpoint, ordinary DRIVE limit of 625 elements, limit of 50 address/place-ID waypoints, status, indices and fallback information.
- [Routes usage and billing](https://developers.google.com/maps/documentation/routes/usage-and-billing): matrix elements are the billing unit; the documented matrix quota is 3,000 elements per minute. Actual project quotas must be verified before activation.
- [Get a route matrix](https://developers.google.com/maps/documentation/routes/compute_route_matrix): REST array responses and per-element errors.
- [Choose fields](https://developers.google.com/maps/documentation/routes/choose_fields-rm): narrow field masks and omission of default scalar values.

The primitive uses DRIVE / TRAFFIC_UNAWARE, coordinate waypoints for approved bases, checked postcode place IDs, and a narrow distance/status/index field mask. It does not request hourly duration, traffic or premium route features.
