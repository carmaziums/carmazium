# Retail location reuse for provider discovery

Date: 4 December 2026 (Europe/London). Continuation of draft PR #1061 from `368282a552ec764a5d91def8dcbd9c29d45dcf7a`.

The director correctly identified the reusable retail integration. Both web and native `LocationContext` already resolve postcodes with Postcodes.io; retail/backend also already has the haversine distance calculation. Earlier searches limited to backend/web library directories missed those contexts. No extra Maps credential is needed for this provider-discovery implementation.

## Implemented

- Existing marketplace screens accept a search postcode, explicitly requested current location, or the saved retail location.
- Radius options: 5, 10, 25, 50, 100 miles and any distance. Nearest-first uses unrounded straight-line distances; displayed distances are approximate.
- Exact, case-insensitive administrative region and county/council-area matching. Scotland and Wales use country when the dataset's region field is null. Pseudo counties are not displayed.
- Provider locations come only from postcodes in the existing shared business address. Missing, ambiguous, unresolvable and unsupported bases are excluded from geographical results. Street addresses and coordinates are not returned.
- Existing indexed service-coverage and vehicle filtering remains first. Discovery filters and nearest sorting then run before 20-row pagination. Price comparison keeps the same discovery restrictions and globally sorts eligible prices by total.
- Discovery fields never enter a quotation or change immutable prices, road distance, service eligibility, KYC or the single account rating. Android preserves filters when returning from a provider profile.
- Invalid inputs, API errors and incomplete/mismatched lookup responses fail closed. Denied/timed-out GPS clears the old centre; late responses cannot replace a newly entered postcode.
- The server uses the same Postcodes.io data source as retail, with sequential bulk requests of at most 100, five-second per-request timeouts, no redirects, and a 2,000-entry memory-only cache (15-minute positive / two-minute negative TTL). No lookup occurs for an unfiltered catalogue.

## Validation

| Layer | Result and scope |
| --- | --- |
| Backend focused regression | 129 passed across discovery, catalogue, comparison and coverage; 39 new discovery cases |
| Actual local PostgreSQL | 89 passed / 11 external skipped; extended existing rolled-back 532-provider test verifies 25 nearby providers across 20/5 pages, region exclusion, and globally ordered comparison with no quotation writes |
| Actual Postcodes.io network | One opt-in case passed: Birmingham, London, Edinburgh and Cardiff radius/nearest/region/council matching; nonexistent origin rejected. Four public valid postcode lookups plus one invalid, across two bulk requests |
| Rendered/native component regression | 220 passed; includes nine new location-control tests and three discovery/navigation/comparison cases. Final navigation-only rerun: 27 passed (overlaps the 220) |
| Static checks | Backend, web and native TypeScript; 118 knowledge fingerprints; git whitespace check passed |
| Chrome | Actual components in isolated local UI fixture: 390px light/dark and 1440px desktop; selected postcode/radius/region/council/order sent through the form; all new fields/actions measured 48px, no horizontal overflow |
| Android | Actual components in Expo Go on emulator-5554, 390dp content column: light normal text and dark 130% text; readable fields, wrapping labels, usable radius picker. Device GPS and physical-device accuracy not claimed |

Local totals overlap CI and each other; do not add them together. Public postcode lookup is real; browser/native API fixtures, business eligibility and comparison routes are synthetic. The database fixture uses only `carmazium_damage_qa`; production, preserved stage and native evidence databases are unchanged.

Evidence:
- [Web light](evidence/geography-web-light.png)
- [Web dark](evidence/geography-web-dark.png)
- [Web desktop](evidence/geography-web-desktop-dark.png)
- [Android light](evidence/geography-android-light.png)
- [Android dark, enlarged text](evidence/geography-android-dark-large-text.png)
- [Machine-readable record](evidence/retail-geography-discovery.json)

## Activation and remaining acceptance

All three new flags default off: `TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED`, `NEXT_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED`, `EXPO_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED`. They were enabled only in isolated tests. Existing marketplace, route-retention, booking and payment gates remain independent.

This is postcode-centre discovery for England, Scotland and Wales. Postcodes.io documents separate commercial licensing for Northern Ireland BT data. BT search origins are rejected and BT provider postcodes are not sent to this new adapter. Existing retail and legacy behaviour is unchanged. No new data licence, service subscription or credential was created.

The existing 500-candidate safety guard remains **before** external geographic lookup. A broad catalogue above that limit must be narrowed by existing category/name/service-postcode filters. No partial first-500 result is returned. A persistent spatial index and full-scale geographical query acceptance remain unfinished.

The shared business postcode is useful for discovery but does not establish an independently verified operational depot. Provider `BASE_RADIUS` booking coverage remains blocked. These filters do not authorize Google road-content retention or activate routing/payment operations.

**Verified weighted programme acceptance remains 52.12%; 47.88% remains.** #1049 stays 3/6 pending complete geographical scope, spatial indexing and retention/cost gates. Do not credit a partial compound gate. #1052 remains 4/7; #1053 remains uncredited. No production deployment/migration, live marketplace activation or store release.

## Data source

Reviewed official [bulk lookup documentation](https://postcodes.io/docs/postcode/bulk/) and [licences](https://postcodes.io/docs/licences/) on 4 December 2026. Attribution is included in geographical API results and displayed by both clients. Postcode centroids and administrative regions describe approximate discovery, not road distance or a verified vehicle-handover address.

## Reproduction

Backend focused tests: `marketplace-discovery.spec.ts`, `marketplace-catalogue.spec.ts`, `marketplace-comparison.spec.ts`, `marketplace-coverage.spec.ts`. Actual public network smoke requires explicit `TRADE_DISCOVERY_NETWORK_TEST=1`; ordinary CI skips it.

The existing `marketplace-offerings.integration.spec.ts` remains restricted to the disposable local QA database. Do not run it against production or preserved stage. Mobile CI now includes `scripts/test-marketplace-geography.test.mjs` alongside the existing suite.
