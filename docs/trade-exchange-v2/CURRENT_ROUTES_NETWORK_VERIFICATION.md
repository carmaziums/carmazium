# Current Routes API and actual road verification — 3 December 2026

Continues #1046/#1049 in existing draft #1061. No application deployment, production routing activation, migration, booking, payment or store release.

## Existing infrastructure and bounded test setup

After the director completed Google Cloud re-verification, the three visible projects were checked. No Maps-compatible credential was available. The default project `gen-lang-client-0481984305` has an existing pay-as-you-go Maps plan with zero displayed prior usage; its existing Gemini-only API key and service account were preserved. My First Project required billing linkage; no billing account was linked or changed.

Only Routes API and Geocoding API were temporarily enabled in the default project. Their previously unused daily quotas were reduced and verified: Compute Routes **50/day**, Geocoding v3 **100/day**. A uniquely named temporary QA key was created with exactly those two API restrictions and the laptop's exact public IPv4 restriction. No key was printed, committed or written to a configuration file. Test processes recovered it directly into memory from the authorised credential dialog.

The console confirmed **27 uses** of that temporary key: **20 geocoding and 7 routing calls** across the initial run, one diagnostic, the corrected run and the final repository test suite. The final suite permits at most six geocodes and two routes, with five-second timeouts and no retries. No subscription was purchased. These volumes are within the published Essentials free usage caps; final billing is not claimed reconciled.

After verification, the owned temporary key was deleted and its absence verified in the credentials table. The pre-existing Gemini-only key/service account remained. Both newly enabled APIs were returned to disabled, verified by their Enable controls. The lower QA quotas remain for any future authorised test setup. No existing application key, production environment variable or paid-service flag changed.

## Current API compatibility

Google's current documentation marks Distance Matrix as legacy and unavailable to new projects. The existing adapter now accepts an explicit backend configuration choice:

- `TRADEXCHANGE_GOOGLE_ROUTING_API=ROUTES` selects current Compute Routes.
- Omitted or `DISTANCE_MATRIX` preserves the existing legacy adapter.
- Unknown values fail closed before any network request.
- Existing `TRADEXCHANGE_ROAD_ROUTING_ENABLED`, credential and quotation-retention gates remain required. No deployed configuration was changed.

Current mode first resolves and verifies both UK postcode endpoints, or both full properties for an address quotation. It routes by verified place IDs using DRIVE, TRAFFIC_UNAWARE, no alternatives, and the narrow field mask for route/leg distance and fallback information. Postcode centroids remain postcode estimates; they cannot become property estimates. Inspection verifies one property and creates no road leg.

The response must contain one route and one valid leg, no provider error/fallback, and bounded integer distances. The first actual run exposed a one-metre difference between Google's route and single-leg totals. The implementation now accepts at most that one-metre discrepancy while preserving the authoritative route total unchanged. Larger differences, fractional/missing distances, multiple legs and a nonzero leg for a zero route are rejected. This is an observed response compatibility correction, not an invented road-distance fallback.

No raw Google responses, coordinates, place IDs, route distances or polylines were saved in this evidence or any database. Submitted public test addresses are fixture inputs. Long-term route-snapshot retention/licensing remains unapproved and separately gated.

## Actual network acceptance

The repository suite `backend/src/services/marketplace-road-routing.external.spec.ts` passed **4/4** against actual Google HTTPS responses:

1. B19 1ES to SW1A 2AA: both UK postcodes verified and a positive driving route returned.
2. 181 Hunters Road, Birmingham B19 1ES to 10 Downing Street, London SW1A 2AA: both properties verified and address-specific driving route returned.
3. The Birmingham property verified for inspection without a road request.
4. 10 Downing Street paired with B19 1ES rejected by the real geocoder/property checks.

These are technical address/routing fixtures, not a transport booking, access permission, transporter-suitability guarantee, authenticated app journey or physical trip. The successful route is tested as positive without retaining its provider-derived mileage.

The external suite is skipped unless `TRADE_GOOGLE_ROUTING_TEST=1`, requires an authorised credential in process memory, rejects production mode, permits only the two expected endpoints, and caps requests. A separate default-mode run confirmed all four cases skipped without network credentials.

## Local verification and acceptance

- **161** routing, catalogue and comparison tests passed across four suites after the one-metre correction. They include both routing adapters through delivery/collection/recovery quotation orchestration and existing immutable-price/failure assertions.
- The separate actual-network suite passed **4** cases. Do not add these to overlapping broad CI totals.
- Backend TypeScript passed including the new external suite.
- Initial diagnostic failures and the corrected rerun are explicitly distinguished in the JSON evidence.
- Exact-head CI is recorded on PR #1061 after push.

This completes the existing #1049 criterion **validate UK postcodes and real road routing through existing integration**. The register moves from 2/6 to 3/6, adding **10/6 weighted points**. Using original unrounded fractions, total verified component acceptance becomes **52.12%**, with **47.88% remaining**. #1048 remains 6/6; #1052 remains 4/7; #1053 remains uncredited.

No credit is claimed for spatial indexes, radius/region filters, retention/commercial terms, full real-address browser/native quotation/booking continuity, staff/physical devices, payments/payouts or production cutover. This is component acceptance, not commercial operation.

## Primary references checked

- https://developers.google.com/maps/documentation/distance-matrix/quick-reference
- https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes
- https://developers.google.com/maps/documentation/geocoding/guides-v3/requests-geocoding
- https://developers.google.com/maps/billing-and-pricing/pricing
- https://developers.google.com/maps/documentation/routes/usage-and-billing
- Public destination address: https://www.gov.uk/government/organisations/prime-ministers-office-no-10/about/social-media-use

[Sanitised network and cleanup evidence](evidence/current-routes-network.json).
