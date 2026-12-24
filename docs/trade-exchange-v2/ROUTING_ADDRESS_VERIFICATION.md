# Road address verification — 3 December 2026

Continues #1046/#1049/#1052 in draft PR #1061. No production deployment or activation.

## Recovered checkpoint

The laptop checkout was clean on feat/tradexchange-direct-bookings at 1b12de7106b368b3643fc4d62a9f6dfaff7ca593. All nine GitHub pull-request workflows succeeded for that commit. PR #1061 was open and draft; #1057 and #1059 were confirmed merged. Chrome debugging was reachable. No tracked or ancestor AGENTS.md was present in this checkout. The existing isolated PostgreSQL process was left intact; previous application session/configuration copies were absent.

## Implemented

The previous postcode adapter trusted a successful matrix distance without checking resolved postcodes. The full-address adapter checked postcodes but could accept a postcode centroid as an address-specific route.

- Postcode and full-address estimates now require exactly one matching UK origin, destination and matrix element. Wrong, absent, ambiguous or non-UK resolved locations fail closed.
- Before a transport address-specific route, Google Geocoding must resolve each full address to a single property result with the intended postcode and GB country. Partial results, postal/locality/street-only results, approximate geometry, malformed coordinates and invalid place IDs are rejected.
- The driving matrix request uses the verified place IDs. Returned postcodes are rechecked before mileage reaches the existing pricing engine.
- Rooftop and range-interpolated properties remain estimates; neither guarantees a suitable vehicle access point or a safe route for a particular transporter.
- Existing flags and route-snapshot approval still control quotation creation. No new API subscription, project activation or production configuration was made.
- API errors are sanitized. No retry, straight-line fallback, persistent geocoder cache or returned place IDs/coordinates/raw responses. Identical full addresses are resolved once per request.
- The provider's existing pickup, delivery and inspection address rows reuse addressWithPostcode, removing the duplicate postcode without editing booking data or immutable quotation prices.

## Cost and provider constraints

A postcode route makes at most one matrix request for one element. A full-address route makes at most two geocoding calls plus one matrix request; identical addresses need one geocode. Each call has a five-second timeout, no redirects and no automatic retries. Existing quotation endpoint throttling is five requests per minute; this is not an account-wide spending cap.

Full-address testing requires an existing credential authorized for both Geocoding and Distance Matrix. No Maps credential was present in the current process or this checkout, and the previous isolated stage configuration was already deleted. Real routing was therefore not executed. Do not enable production routing to work around test configuration.

Provider documentation checked on 3 December 2026:
- [Geocoding request and response](https://developers.google.com/maps/documentation/geocoding/requests-geocoding): partial_match, address components, property result types and geometry precision.
- [Distance Matrix request and response](https://developers.google.com/maps/documentation/distance-matrix/distance-matrix): place-ID inputs and single-element responses.

The existing adapter remains on Distance Matrix. API availability on the existing project, current terms/retention, actual fees and quotas must be verified before activation. No claim of licence approval or live pricing validation.

## Verification

- Initial targeted routing/address/catalogue/coverage/pricing run: 135 passed across five suites.
- Three additional catalogue-to-routing cases for delivery, collection and recovery: the complete 36-test catalogue suite passed. These exercise the actual routing class with mocked HTTP responses, preserve the prior accepted price, and reject a postcode centroid before another quotation is written.
- Thus 138 distinct affected backend tests passed across the five suites, with overlapping reruns not added twice.
- Backend TypeScript and Nest build passed (587 files compiled). Frontend TypeScript passed.
- Seven existing web/native lifecycle regression checks passed.
- No real Maps request, physical-device test, new signed-in browser acceptance or bank payout is claimed. HTTP and database mocks in the new cases remain explicit; earlier real PostgreSQL/Stripe evidence is unchanged.
- Exact-head CI is recorded on the existing PR after push.

## Acceptance and next dependency

Weighted accepted component progress remains 47.95% / 52.05% remaining. No additional criterion is checked by this hardening tranche. Geography still needs actual routing/full-address journeys, spatial indexes and radius/region filtering, verified operating locations and retention/cost acceptance. Inspection fixed-package address validation is unchanged and still requires separate real-location acceptance. Completion evidence, payments/refunds/disputes/reconciliation, native devices and controlled release remain open.

One account, one shared business profile, one core KYC and one overall account rating remain unchanged. All unfinished marketplace creation/payment flags remain disabled in production. No migration, merge, live payment or store release.

## 3 December inspection-address continuation

Inspection's fixed package price previously bypassed property verification when a full address was submitted. The quotation orchestrator now verifies that single UK property through the existing geocoder before saving an ADDRESS_ESTIMATE or permitting a capacity hold. Postcode-only package comparisons remain available without a geocoding request. A centroid, partial result, wrong postcode/country, missing configuration or provider failure cannot produce an address-specific quotation.

No road leg is invented for inspection; fixed gross/commission/provider pence remain unchanged. Provider eligibility is rechecked after the external call. Geocoder place IDs, coordinates and response content stay in request memory; the saved address is the customer's input. Returned attribution identifies Google Maps.

Verification: 99 targeted catalogue/routing/address tests passed, including eight new inspection cases. All 70 PostgreSQL marketplace cases and backend TypeScript passed with explicit synthetic property-verification adapters in database fixtures. No genuine Google request or real-road acceptance is claimed. Historical snapshots remain immutable.

Official request/response and retention guidance reviewed on 3 December 2026:
- https://developers.google.com/maps/documentation/geocoding/guides-v3/requests-geocoding
- https://developers.google.com/maps/documentation/geocoding/policies

Routing activation and route-snapshot retention remain separate release gates. No production flag, migration or payment change. Weighted acceptance remains 47.95% / 52.05% remaining.

## 3 December actual network continuation

The previous missing-network-evidence boundary is superseded by [current Routes API and actual network verification](CURRENT_ROUTES_NETWORK_VERIFICATION.md). Four bounded real Google cases passed. Production routing remains disabled; geography filters/indexes, retention/commercial terms and full authenticated application quotation/booking continuity remain open.
