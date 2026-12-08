# Release web HTTP and performance lab — 5 December 2026

This is an isolated production-build frontend experiment, not production performance or release acceptance. The exact baseline is `97a21dfa4edf489de1e2b40c0437156ab5a84dfe`. Both baseline marketplace flag modes passed **106/106 HTTP assertions across 32 route responses**. The first follow-up at committed fbbbdddd passed a further **53/53 assertions across 16 routes**, removed the observed desktop delivery shift and reduced the inspection shift. A remaining inspection first-render category mismatch is corrected in source and awaits the next committed-source measurement.

## Reproduction and isolation

Run `node scripts/qa/verify-tradexchange-release-web.cjs <full-reviewed-commit> [both|off|on]` with existing repository dependencies and Chrome CDP9223. The runner rejects an existing evidence directory rather than overwriting it. Evidence is stored per source SHA, including the exact executed runner.

The runner archives only the reviewed web source/configuration into a disposable directory, uses an existing node_modules junction and its own .next, and builds with Next webpack. It uses owned loopback web8139 and API8141 plus a new isolated Chrome context. Existing API3110, Metro8096, normal browser cookies, repository .next and production settings are untouched. No dependency installation is performed.

The synthetic adapter serves 20 provider cards per page, 40 total, with text-only provider inventory and no logos. Credentialed CORS and renderable-card count are checked before measurement. It rejects mutations with405. Browser requests and server-side fetches are confined to the owned loopback origins; external fonts, maps and analytics are blocked. The ordinary guest cookie banner and app-promotion UI remain present.

Each build records exact flags. Marketplace is false/true for off/on; provider drafts and discovery geography remain false. API, websocket and Supabase origins point to the synthetic adapter, with a dummy non-secret key. No user credentials or local .env files are copied.

## Baseline provenance

[Raw report](evidence/release-web-97a21df/release-web-lab.json) · [executed runner](evidence/release-web-97a21df/executed-runner.cjs)

- Started 05:58:08 UTC; finished 06:04:37 UTC on 5 December 2026.
- Source archive SHA256: `c1b145deac2640818e9b295a0b70b37625a9ce2491e6cc1c40d0ab5e9dbdb854`.
- Executed runner SHA256: `ffd239bfef53b0dc4f300ef2d9a24875a031eee7dfd4fe86d4ae4fae84c78d58`.
- Lockfile SHA256: `cd10c7fb2c8ac42090e2431f60b2e11752b5e4ccbc58d12480080c341a739e24`.
- Node24.19.0, Next16.1.3, React/ReactDOM19.2.3, TypeScript5.9.3, Chrome158.0.8127.89. Package hashes, route-manifest hashes, build IDs and actual flags are in the raw report.
- Build time: off112848.96ms; on114807.40ms. These local build times are not serving-performance criteria.
- Both builds and all owned listeners, browser contexts and temporary snapshots were cleaned. The raw evidence and its exact runner are preserved unchanged. Early unsuccessful harness attempts are not counted as results.

## HTTP crawl

Each flag mode checked16 routes with53 assertions. The crawl covers auctions, delivery/collection/recovery and inspection public entry pages; legacy services/request/auction entry redirects; job/lead/new-service/private auction routes; robots and sitemap. Checks inspect response status, exact legacy308 destination, canonical URLs, flag-aware descriptions, public structured data/legacy anchor, private noindex without conflicting explicit index, and robots/sitemap exclusions. The raw report records each assertion and response metadata.

Build/server logs, sitemap snapshots and12 browser captures are alongside the report. These are local candidate-source HTTP responses. They do not prove a deployed CDN, search-engine crawling/indexation, authenticated authorization or real API behavior.

## Measured browser samples

For each mode:24 samples across auctions, delivery and inspection. Mobile390×844 at scale3 has three cache-disabled and three cache-enabled samples per route; desktop1440×844 at scale1 has one of each. CPU and network were unthrottled. A cache-enabled first sample may populate the cache; it is not asserted to be a fully primed warm cache. Samples wait for the new document, completed load and (flag-on directories) all20 provider cards, then observe for three seconds.

Raw measurements include navigation/TTFB, FCP, LCP candidate, cumulative layout-shift value and sources, resource transfer/decoded sizes, long-task count and observed blocking milliseconds. The raw field named cls sums layout-shift entries without recent input during this short observation; it is not a session-window Web Vitals CLS implementation. Table values use that same bounded shift sum, so they must not be interpreted as a field metric. No Lighthouse or field INP score was measured. There is no repository numeric TradeXchange threshold against which to claim a pass.

Mobile medians in milliseconds (three samples per row/cache):

| Flag | Route | Cache-disabled FCP | Cache-disabled LCP | Cache-enabled FCP | Cache-enabled LCP | Maximum observed shift sum |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Off | Auctions | 88 | 124 | 80 | 88 | 0 |
| Off | Delivery | 72 | 88 | 68 | 80 | 0 |
| Off | Inspection | 72 | 92 | 64 | 88 | 0 |
| On | Auctions | 80 | 96 | 64 | 72 | 0 |
| On | Delivery | 80 | 136 | 72 | 108 | 0 |
| On | Inspection | 68 | 128 | 76 | 104 | 0 |

Mobile resource-transfer medians in bytes:

| Flag | Route | Cache disabled | Cache enabled |
| --- | --- | ---: | ---: |
| Off | Auctions | 569537 | 14284 |
| Off | Delivery | 558708 | 27482 |
| Off | Inspection | 555228 | 26887 |
| On | Auctions | 1373900 | 18193 |
| On | Delivery | 636872 | 49038 |
| On | Inspection | 642712 | 48825 |

All mobile samples recorded zero observed blocking milliseconds. These local synthetic numbers do not establish customer network/device performance.

## Observed loading shift and first follow-up

Flag-on desktop delivery recorded a shift sum of0.7940448727694162 for both cache modes; inspection recorded0.7052893580486831 cache-disabled and0.8522906793048973 cache-enabled. All20 provider cards rendered. Shift sources identify the footer app-promotion section moving from its initial visible position at approximately y124.67 beyond the viewport when the short URL-dependent Suspense fallback resolves.

The first correction changes only MarketplaceEntry's loading status to reserve a viewport height. The same flag-on production lab ran at `fbbbdddd35f3b595941fc233d4ec0110c07a4095`: [raw report](evidence/release-web-fbbbddd/release-web-lab.json), [executed runner](evidence/release-web-fbbbddd/executed-runner.cjs). It recorded24 samples and6 screenshots, all20 directory cards per sample,53/53 HTTP checks and no recorded browser sample errors. Lock/dependency versions are unchanged. Build time was112410.88ms; run started06:20:54 UTC and finished06:24:08 UTC. Runner SHA256 is `4d2bd8c9796ac68a5a17b20cc5d6342e0a1ca4f18a0571a8f6dd488005aeae58`; archive SHA256 is `d3f5bcac6c96f3254397a4db5cb658cc97c65fcf5339b5a9967bf862e2acce9f`.

| Desktop route/cache | Baseline observed shift sum | fbbbdddd observed shift sum |
| --- | ---: | ---: |
| Delivery, cache disabled | 0.7940448727694162 | 0 |
| Delivery, cache enabled | 0.7940448727694162 | 0 |
| Inspection, cache disabled | 0.7052893580486831 | 0.18213723338445428 |
| Inspection, cache enabled | 0.8522906793048973 | 0.18213723338445428 |

The remaining inspection trace shows destination/condition fields initially rendered as delivery, then removed when the comparison query effect applies inspection. MarketplaceComparison's initial category was hardcoded to delivery. The approved one-line lazy initializer now uses the same validated category/default as the existing query-change effect. Eight SSR tests cover the two suspended entry pages and six first-render category cases;57 rendered condition/comparison/accessibility/vehicle cases and web types pass. Existing query effects, invalidation, expiry checks and unrelated drafts are unchanged. Its measured effect awaits the next committed-source run. No shared responsive-filter change was made.

fbbbdddd mobile medians remain local observations:

| Route | Cache-disabled FCP/LCP ms | Cache-enabled FCP/LCP ms | Cache-disabled/cache-enabled resource bytes | Maximum shift sum |
| --- | --- | --- | --- | ---: |
| Auctions | 80 / 96 | 64 / 68 | 1373970 / 13921 | 0 |
| Delivery | 72 / 140 | 72 / 96 | 636501 / 42982 | 0 |
| Inspection | 68 / 128 | 68 / 100 | 642801 / 49821 | 0 |

Independent post-run verification confirms no8139/8141 listeners, no owned snapshot or runner process, and no isolated Chrome contexts before or after this run: [process/listener proof](evidence/release-web-fbbbddd/cleanup-independent.json), [contexts before](evidence/release-web-fbbbddd/cleanup-context-before.json), [contexts after](evidence/release-web-fbbbddd/cleanup-context-after.json). This proof supplements the executed runner's overly broad cleanup flags; its successful report is not relied on alone for cleanup. The reusable runner has since been hardened to require observed child exit, confirm the exact created contexts are absent, await adapter closure, retain the snapshot if preview stop is unconfirmed and exit nonzero on cleanup uncertainty. Four focused tests exercise real stopServer code with controlled exit/termination failure events. Independent source review is clear.

## Limits

This closes a bounded reproducible HTTP/frontend measurement gap only. Real release-candidate hosting and API latency, authenticated/private page content, real provider images, map/font/CDN behavior, low-end devices, throttled networks, field INP, Lighthouse accessibility/performance scoring, assistive technology, paid routing and commercial activation remain outside this experiment. No percentage or whole #1055 acceptance credit is inferred.
