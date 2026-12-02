# SEO sprint — 2 December 2026
Related: #568; follows #1044. Source baseline main 99d82a649; dealer promotion #1059 is merged, Trade Exchange #1057 remains open. This sprint changes only comparison-article next-step links; no overlap with pricing implementation, dashboards, payments or apps.

## Fresh measurements
Read authenticated Google Search Console, www URL-prefix property, Web, United Kingdom, 3–30 November 2026 on 2 December. Reporting ends before the 1 December SEO deployment, so these figures cannot establish its effect.
- 433 clicks, 36.5k impressions (rounded), 1.2% CTR, average position 22.4.
- Branded query carmazium: 170 clicks / 368 impressions / position 1.0. Do not subtract this alone to estimate all non-brand traffic; other brand variants exist and anonymous query rows are omitted.
- Non-brand carwow alternatives: 0 clicks / 3,766 impressions / position 8.9.
- Device breakdown: desktop 3,755 impressions / 0 clicks / 8.9; mobile 11 / 0 / 7.5. This concentration does not prove bot traffic or explain zero CTR.
- Main Carwow article: 3,509 impressions / 0 clicks / 8.8. Singular tag archive: 211 / 0 / 9.6. Other comparison articles have 34 and 14 impressions; page rows need not sum to property totals.
- we buy any car alternatives: 1 / 213 / 13.8; how much is my car worth: 0 / 193 / 19.8; where do car dealers buy cars: 2 / 17 / 12.6.
Compared with the previous 2–29 November snapshot, windows overlap by 27 days. No causal or daily ranking improvement claimed.

Source: https://search.google.com/search-console/performance/search-analytics?resource_id=https%3A%2F%2Fwww.carmazium.com%2F&num_of_days=28&metrics=CLICKS%2CIMPRESSIONS%2CCTR%2CPOSITION&country=gbr&query=!carwow%20alternatives&breakdown=device

## Implementation
Live Carwow article returns HTTP 200, index/follow, descriptive title and description. Its relevant next-step cards only linked /sell. Extend the shared editorial links component for selling-comparison titles/tags to include /auctions/how-it-works and /pricing. Keep the three-card limit and existing buying/body-type behaviour. No competitor claims, titles or CMS content are changed without source review; this improves contextual navigation, not the search snippet itself.

Fresh public requests verified /pricing, /auctions/how-it-works and /sell return HTTP 200 with self-canonicals. The 1 December car-value-heading section remains live on /sell.
Local TypeScript, focused component ESLint, 12 existing SEO/seller-handoff checks, 98 knowledge fingerprints and git diff whitespace check pass. CI, preview and production evidence will be recorded in the PR.

## Limits and next work
Windsor Search Console reads remain blocked by its one-account free-plan limit against three connected accounts. Browser fallback succeeded; no upgrade or disconnection. No indexing requests repeated. No new GA4 attribution, indexing-count or Core Web Vitals measurement in this focused sprint.
Next: inspect the desktop search result presentation and review the existing comparison's introductory summary/title against current primary sources before a controlled snippet/content change. Measure after Google has post-release data; preserve the established URL and avoid creating duplicate comparison articles.
No paid service, spend increase or third-party communication.
