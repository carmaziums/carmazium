# CarMazium organic search programme — 1 December 2026

Related tracker: #568. Owner objective: first-page Google visibility that brings car sellers, buyers and dealers. First-page placement cannot be guaranteed; measure query-level results and business outcomes, not a site-wide “SEO score”.

## Verified Google baseline

Read directly in authenticated Google Search Console, property https://www.carmazium.com/, Search type Web, 2–29 November 2026 (28 days), on 1 December. These are www-prefix property figures, not an all-host domain export. Search Console labels its last performance update four hours earlier.

| Scope | Clicks | Impressions (rounded UI) | CTR | Average position |
| --- | ---: | ---: | ---: | ---: |
| All countries | 455 | 60.4k | 0.8% | 16.4 |
| United Kingdom | 428 | 35.1k | 1.2% | 22.5 |

Selected UK query rows:

| Query | Clicks | Impressions | Average position |
| --- | ---: | ---: | ---: |
| carmazium | 169 | 376 | 1.0 |
| carwow alternatives | 0 | 3,768 | 8.9 |
| we buy any car alternatives | 1 | 202 | 14.0 |
| how much is my car worth | 0 | 193 | 19.8 |
| where do car dealers buy cars | 2 | 16 | 13.0 |
| car valuation | 0 | 688 | 47.0 |
| car value | 0 | 457 | 28.8 |
| compare cars side by side | 1 | 22 | 9.6 |

Average position is an aggregate, not a guarantee that every user sees a particular result position. Query rows can omit anonymised queries and must not be summed as a substitute for property totals.

For “carwow alternatives”, the article /blog/carwow-alternatives-uk-2026-best-ways-to-sell-your-car has 3,507 UK impressions, zero clicks and position 8.8. The singular tag archive has 215 impressions and position 9.6; the WeBuyAnyCar comparison has 34 and position 10.9; the general selling-platform guide has 14 and position 11.9. This merits a separate snippet, device and date-trend investigation; it does not prove cannibalisation, invalid traffic or a specific ranking cause.

Performance source:
https://search.google.com/search-console/performance/search-analytics?resource_id=https%3A%2F%2Fwww.carmazium.com%2F&num_of_days=28&metrics=CLICKS%2CIMPRESSIONS%2CCTR%2CPOSITION&country=gbr

## Indexing and experience

Page indexing report last updated 27 November: 1,193 indexed; 172 not indexed.

| Exclusion | Count |
| --- | ---: |
| Noindex | 66 |
| Alternative with proper canonical | 39 |
| Robots blocked | 2 |
| Not found | 1 |
| Discovered, currently not indexed | 52 |
| Crawled, currently not indexed | 12 |

One additional indexed URL is blocked by robots. No blanket “Validate fix” or removal was performed: private, removed, duplicate and intentionally noindex pages need different treatment.

The discovered sample includes the service-history value guide, Motorway-alternatives guide, partner-account guide, and other condition/valuation articles. The crawled sample includes seller profiles, vehicle pages and a service-request URL. These are report examples, not a complete URL-level audit.

Overview Core Web Vitals: 92 good mobile and 92 good desktop URLs, zero needs-improvement/poor in each displayed group. These are Google's grouped field-data counts, not a Lighthouse test or proof every page is fast. Product snippets: 46 valid, zero invalid; breadcrumbs: 81 valid, zero invalid.

## Public checks and first implementation

Fresh public inspection of homepage, /sell, robots.txt and three existing articles. Homepage and /sell return 200, index/follow, descriptive metadata and self-canonical tags. robots.txt allows public crawling and excludes private application routes.

The service-history and Motorway-alternatives articles return 200, index/follow and self-canonical in their page head, despite appearing in the discovered-not-indexed report. The Carwow-alternatives article likewise returns 200 and index/follow.

Add a visible “How much is my car worth?” section to /sell that explains estimate versus offer, retail asking price versus dealer bid, and condition evidence. Link the three inspected guides contextually from that page. Keep the form, valuation calculation, fee rules, existing FAQs/schema, app builds, robots and canonicals unchanged. This is an incremental content/discovery improvement, not proof of a ranking gain or a fix for all excluded pages.

Linked routes:
- /blog/does-service-history-affect-your-cars-value-uk-guide-2026
- /blog/carwow-alternatives-uk-2026-best-ways-to-sell-your-car
- /blog/motorway-alternatives-uk-2026-best-places-to-sell-your-car

Reference: Google recommends useful content and contextual crawlable links:
https://developers.google.com/search/docs/crawling-indexing/links-crawlable

## Ordered next work

1. Validate the PR through existing CI and preview, then verify deployed /sell HTML, links and mobile layout. Record the actual release date; never label branch changes as deployed.
2. Inspect the two discovered guide URLs in current GSC URL Inspection. After real changes are deployed and live tests pass, request indexing once if still useful and excluded. Do not repeatedly submit unchanged URLs.
3. Investigate the Carwow comparison's zero-click impressions by device, country and recent week. Review the title/intro and comparison table against current primary competitor sources before editing commercial claims. Preserve its established URL.
4. Improve the relevant WeBuyAnyCar comparison and dealer stock-sourcing guide after page-level mapping and content review, prioritising the observed positions 14 and 13. Avoid duplicate near-identical articles and thin location pages.
5. Review remaining excluded public URLs against current status, canonical, stock availability and unique reader value. Preserve private-route protections.
6. Compare matched 28-day UK web reports after release. Track non-brand query clicks, targeted query positions and CTR, indexed priority pages, then organic valuation/listing/dealer conversions when reliable analytics access is available. Do not invent conversion counts or targets from this baseline.

## Execution limitations

Windsor lists the Search Console connection but refuses data reads because three accounts exceed its free-plan limit. Direct Search Console browser access succeeded; no upgrade or account disconnection was made. The local execution environment briefly disconnected after repository clone and later recovered. Twelve existing seller-handoff and SEO indexing checks pass locally, as do all 98 reviewed knowledge-source fingerprints. Record remaining CI/build outcomes in the PR.

No paid SEO subscription, advertising-budget change, purchased backlink, customer message or new recurring task was created.

## URL inspection action

On 1 December at approximately 17:56 UTC, current Google URL Inspection confirmed the Motorway-alternatives guide remained discovered but unindexed. The live Google test reported “URL is available to Google” and “Page can be indexed”, with one valid breadcrumb item. One indexing request was submitted and Google confirmed addition to its priority crawl queue. This is submission evidence, not indexing or ranking evidence.
