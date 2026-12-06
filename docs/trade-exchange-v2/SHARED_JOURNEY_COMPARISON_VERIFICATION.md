# Shared journey comparison verification — 3 December 2026

Continues existing draft PR #1061 from clean head `ca129a65cca9c2d7a062805125250f4ff0582a7c`. This is development implementation and scoped verification, not marketplace activation.

## 6 December 2026 update

A transport offer can change while the road service calculates mileage. Four regression cases reproduced missing results before the correction. The comparison now ranks the final eligible revisions, including newly published prices that can use the shared route. When a new revision needs private mileage outside the original plan, the customer must compare again. The server makes no speculative extra routing request.

Both updated clients send the optional comparisonVersion on Next and Previous. It covers the ordered offer and package identifiers, calculated prices, shared distance and excluded-price count across all pages. Each request checks eligibility and calculates prices again. A mismatch returns HTTP 409 and the customer can restart from page one. The version grants no access and reserves no price. Older clients can still compare but do not detect changes between separate page requests.

A fresh local PostgreSQL database passed 19 saved-provider tests, including a guarded HTTP comparison with 21 providers. Removing the cheapest saved provider invalidated page two and a fresh search returned the remaining 20 in order. Another test added a cheaper bookmark during routing and excluded a separate account's private bookmark. The database was removed. Authentication and mileage used test fixtures. Web and native rendering tests exercised both paging directions and a fresh search. Real road, eligible supplier, signed application and checkout continuity remain open.

## Original behaviour

The existing marketplace now offers one journey calculator across eligible published providers. The authenticated, throttled `POST /services/marketplace/comparison` endpoint validates category, postcodes, vehicle condition/type, optional date and filters. It reuses the catalogue's publication, shared business/KYC, capability, insurance and coverage gates.

Transport comparisons request one server-derived road route per comparison, calculate every eligible published rule with the existing integer-pence engine, then sort the final VAT-inclusive customer totals before pagination. A provider beyond the first alphabetical page can therefore be the cheapest result. Eligibility is reread after routing; paused or replaced revisions are removed. The existing 500-revision catalogue limit fails explicitly rather than returning a misleading incomplete comparison.

Inspection comparisons show each supported package separately, including its name, scope, checks and duration. They do not claim that differently scoped packages are equivalent. No routing call is needed for postcode-only fixed inspection prices.

Comparison is read-only: it creates no quotation snapshot, hold, booking, payment or new business identity. Results expire after 15 minutes. Selecting a card carries only journey inputs and the selected package into the existing shared-profile calculator; the customer must obtain a fresh immutable quotation, confirm full addresses and check capacity. Original saved prices and historical bookings remain authoritative.

The web page reuses the existing provider card. Pending replies cannot restore old results after input/filter changes or unmount; duplicate submit taps share one request. Failed refreshes remove previous totals. Expired results cannot be selected. Minimum controls are 48 CSS pixels high.

## Verification

- Backend comparison/catalogue/pricing/address/road-routing suite: **165 passed**. Includes three transport categories, package scopes, VAT/base/minimum calculations, global sorting/pagination, deterministic ties, changed eligibility, failed routing, rejected client mileage/prices, and disabled gates.
- Actual disposable local PostgreSQL marketplace suite: **85 passed; 11 external cases skipped**. Four new cases cover published/unpublished/paused delivery, collection, recovery and inspection offers, preserved quotation rows and unchanged revision history. Routing and test eligibility remain synthetic. Preserved stage and production databases were not used.
- Web marketplace/TradeXchange regressions: **153 passed**; this includes the ten marketplace helper tests, so do not add those ten again.
- Rendered comparison/dashboard/completion/native-service regressions: **92 passed**; this includes eight new comparison lifecycle tests, so do not add those eight again.
- Web and backend TypeScript passed.
- Actual Chrome component rendering passed at **320, 390, 768 and 1440 CSS pixels**, in light and dark modes: no horizontal overflow, minimum measured text contrast **5.80:1**, minimum control height **48 px**. The first check found dark red action labels below 4.5:1; scoped button/card colours were corrected before final captures.
- Chrome used a loopback fixture with synthetic API replies and external requests blocked. This is real browser rendering, not real authenticated road-network acceptance. The development overlay and existing assistant greeting may appear in fixture screenshots.

## Evidence

- [Browser measurements and profile input links](evidence/comparison-browser.json)
- [Light mobile](evidence/comparison-light-390.png)
- [Dark mobile](evidence/comparison-dark-390.png)
- [Light desktop](evidence/comparison-light-1440.png)
- [Dark desktop](evidence/comparison-dark-1440.png)

## Remaining acceptance

Real road-provider credentials/contract approval and geographical/address journeys remain outstanding. Full authenticated comparison-to-booking and native comparison still need acceptance. Unsupported automatic non-running/damaged pricing, base-radius geography, advanced supplements/discounts and additional route legs remain fail-closed under existing eligibility rules. No general claim is made that all required pricing models or provider capabilities are commercially ready.

No production flag, configuration, database schema, account, payment or store release was changed. The original application identity and one overall account rating remain. #1050's compound universal-comparison gate is not marked complete solely from these tests. Overall verified weighted acceptance remains **47.95% complete / 52.05% remaining**.
