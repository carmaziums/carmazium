# Road quotation review, 7 December 2026

## Decision

Keep durable Google road quotations disabled. The [general terms](https://cloud.google.com/maps-platform/terms) restrict caching. [Routes section 20](https://cloud.google.com/maps-platform/terms/maps-service-terms) describes temporary coordinate storage and separate rules apply to identifiers. The review found no express permission there to retain a calculated distance indefinitely in the immutable booking record. This is an unresolved permission question. No permission was requested or assumed. Check the applicable account agreement before enabling storage. Never substitute straight-line miles for a road quotation.

Keep voluntary retail location and manual postcode discovery available within supported coverage. [Postcodes.io](https://postcodes.io/docs/licences/) identifies separate Northern Ireland commercial conditions. No additional permission was obtained.

## Request exposure

The [prior network exercise](CURRENT_ROUTES_NETWORK_VERIFICATION.md) observed 20 geocodes and seven routes. The former QA caps of 100 geocodes and 50 routes daily would bound a 31-day exercise to 3,100 and 1,550 respectively if enforced across all relevant calls. The [public price table](https://developers.google.com/maps/billing-and-pricing/pricing) is per SKU. Other projects on the billing account, matrix elements, higher service tiers, taxes and negotiated rates can change exposure. These counts do not reconcile an invoice or authorise any spending.

The shared Redis counter reserves attempts before external calls. Matrix elements also consume rolling-minute capacity. Loss of Redis data can erase counts. Retain provider-side quotas, persistent no-eviction Redis and billing reconciliation. Compare actual per-SKU activity to quota and account allowances before activation. Stop routing on discrepancies. No new API, credentials or quota were enabled.

## Comparison change

Earliest transport searches exclude fully occupied providers before requesting the journey or private operating-base legs. After routing, re-read eligibility and capacity. A newly eligible provider needing uncaptured private mileage forces a retry. No availability check reserves a slot. Price-only and nearest searches retain their original semantics.

The PostgreSQL regression reserves the last place inside a synthetic routing response, checks exclusion and stale pagination, asserts zero additional route requests while full, then cancels and checks reappearance. This covers request avoidance and the race. Actual billing reconciliation, retention authority, real supplier coverage and device journeys remain open.
