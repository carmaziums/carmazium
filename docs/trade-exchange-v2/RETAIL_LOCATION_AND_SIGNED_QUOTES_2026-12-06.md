# Trade Exchange location and quote checks, 6 December 2026

## Scope

PR #1061 remains a draft. All tests used a disposable PostgreSQL clone with synthetic businesses and a loopback API. No live booking, checkout, publication or store release was enabled.

The [first Android build](https://github.com/carmaziums/carmazium/actions/runs/47609164467) used source 6ff925afb, package uk.carmazium.qa, version 100177. Its installed SHA-256 was 7a56ad9505c8a830afc06fd8ec1bd444148759168ddff2e8228d1d3b00471dc9. The isolated host used the preview switch subsequently committed in 303511539. Set TRADE_NATIVE_NORMAL_APP_CHARGE_PREVIEW=1 on that host to exercise the refundable charge. It defaults off, ignores ambient payment flags and does not enable checkout.

## Signed Android observations

On BlueStacks at 900 by 1600, starting on the signed-in dealer dashboard, Provider Dashboard opened My services in one tap. My work took a second tap and opening an expired collection took a third. The detail showed the historic GBP 62.50 price, GBP 56.87 original allocation and GBP 5.63 commission. The current fee preview did not reprice it.

From My work, opening navigation, expanding TradeXchange, choosing its overview and tapping Vehicle transport opened delivery search in four taps. One saved provider remained visible after the app update. The comparison carried the vehicle and postcodes to the provider quotation.

## Quote reconciliation

The isolated route fixture used 48 miles for B1 1AA to M1 1AE and 50 miles for the synthetic full addresses. These are simulated distances. The same business offered all four services. The database retained separate postcode and address snapshots under CUSTOMER_SERVICE_3_V1. Amounts below are GBP. Supplier and commission columns refer to the address quote and exclude the customer charge.

| Service | Postcode total | Address service | Customer charge | Address total | Supplier | Commission |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Delivery | 51.50 | 50.00 | 1.50 | 51.50 | 45.50 | 4.50 |
| Collection | 51.50 | 50.00 | 1.50 | 51.50 | 45.50 | 4.50 |
| Recovery | 74.16 | 75.00 | 2.25 | 77.25 | 68.25 | 6.75 |
| Inspection | 144.20 | 140.00 | 4.20 | 144.20 | 127.40 | 12.60 |

Delivery and collection met the GBP 50 minimum. The mileage line increased by GBP 2 and the minimum adjustment fell by GBP 2. Recovery explicitly showed the GBP 3.09 increase, including the change to the customer charge. Inspection retained the fixed package price. The app explained proportional refunds and marked estimates unavailable for booking.

A read-only check independently asserted both precisions for all four categories, route distance, service amount, 3%, total, 91% and 9% in integer pence. Sorted row digests matched the original database for four bookings, twelve booking events, four jobs, nine publications and eleven offering revisions. Payments and settlement operations remained empty.

## Navigation and location

On the local web preview an authenticated synthetic dealer owner reached delivery providers from the dealer dashboard in three activations at both 1440 and 390 CSS pixels. The path was main menu, TradeXchange, Vehicle Transport. Each fresh dashboard run also needed Skip tour once, counted separately. The dashboard requested the missing dealership phone. No contact details were invented. These measurements cover the menu path only.

Retail and Trade Exchange web searches now call the same foreground browser location function. The provider filter also accepts the saved retail postcode, saved coordinates or a manually entered postcode. Provider coordinates are rounded to four decimal places. A newer postcode takes priority over a late GPS result. Native continues to use foreground device permission and the saved retail postcode. Location-based discovery remains a separate rollout setting. A nearby business can still be outside the required service coverage. Straight-line radius cannot price a road journey.

On web source 1f8385924, discovery was enabled only in the local preview and its disposable API configuration. An isolated signed-in Chrome context used a simulated Birmingham position and real GB postcode lookup for the synthetic business bases. The logged-in comparison no longer asked the user to sign in. Both owned browser sessions were revoked locally and their contexts closed.

| Centre | Radius in miles | Region | Result |
| --- | ---: | --- | --- |
| Simulated Birmingham device | 5 | West Midlands | Two providers at about 1.6 miles |
| Same device | 5 | London | None |
| M1 1AE replacing GPS | 5 | Any | None |
| M1 1AE | 100 | Any | Two at about 69.1 miles |
| B19 1ES | 5 | West Midlands | Two at the same postcode centre |

B1 1AA was usable in the synthetic road fixture but returned an unresolved postcode in the separate discovery lookup. The UI showed the error and removed prior results. The devices did not establish ordering between providers at different distances. No real user location was collected for this exercise.

The web type check and 23 focused geography, postcode and layout tests passed. The reviewed search knowledge now tracks the shared source. All 142 fingerprints and 41 related tests passed after correcting the stale fingerprint.

For repeat runs, set TRADE_NATIVE_NORMAL_APP_GB_POSTCODE_LOOKUPS=1 only on the disposable host and NEXT_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED=true on the matching local web preview. Use public GB test postcodes. This permits external postcode resolution and defaults off. The browser run used the equivalent temporary discovery flag in the archived host. The committed opt-in was then checked directly with the catalogue and the clone, reproducing all five rows above. Disabled discovery and an unsupported BT lookup both rejected the request. All 46 host tests passed. No live configuration changed.

## Android greeting correction

The first signed run exposed the recurring MaziuM greeting over the centre of Compare journey prices and part of the address form. An uncovered edge worked. A regression test failed before the fix. Source 303511539 suppresses this greeting on Services without changing account dismissal preferences or removing the assistant launcher. All 50 MaziuM tests passed.

The [corrected QA build](https://github.com/carmaziums/carmazium/actions/runs/47610759563) used source 303511539 and version 100178. Installed SHA-256 was 849cf970231a567f3e66506cf3fe79fc8a61690b7123f9d9ecfdb3d80449030f. Both APKs matched their artifact checksums and the existing QA certificate. The second update retained the session and saved provider. Across 23 accessibility tree samples over 47 seconds, the comparison control and assistant launcher were present every time. The greeting appeared zero times. Tapping the centre of Compare journey prices produced the GBP 51.50 result with its GBP 1.50 charge.

## Limits and next verification

The 150 marketplace tests passed, including rendered geography coverage. Counts overlap other suites. The signed APK exercise covered quote continuity and the greeting. It did not certify native device geography, iOS, all account roles or payment delivery. The 33 of 48 weighted acceptance register stays at 63.21%. No new compound criterion is complete.

Keep production unchanged. The next integrated run needs eligible provider evidence, an approved operating base, permitted routing and retention, and a tested path through payment, cancellation, refunds, disputes and settlement. Actual Stripe costs remain unverified. The existing sandbox refund follow-up remains scheduled. Check the [acceptance register](PROPORTIONAL_REFUNDS_2026-12-05.md) before release. No licensing enquiry was sent.
