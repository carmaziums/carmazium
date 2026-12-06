# TradeXchange accessibility, performance and SEO verification — 5 December 2026

Scope: the accessibility/performance/SEO portion of issue #1055, read with REMAINING_ACCEPTANCE_2026-12-05.md and docs/native/STORE_ACCESSIBILITY_DEVICE_QA.md. This is bounded implementation and verification evidence, not closure of that compound acceptance criterion and not a change to weighted completion.

Source baseline for the final browser run: 54c0e47f4e66f09b8213e41b274abdfad1ebc258, with the changes described below in the working tree. The parent checkpoint binds these files to the final candidate commit. No production setting, routing flag, account, payment, deployment, API3110, Metro8096 or device session was changed.

## Findings and resulting behaviour

| Area | Concrete finding and fix | Evidence obtained | Remaining criterion evidence |
| --- | --- | --- | --- |
| Web keyboard results and recovery | Paging removed the focused button without a deliberate destination. Directory and comparison now focus a persistent result summary, or the returned error, after their own response. A newer focus choice is respected; query changes discard obsolete intent. | Real Chrome Enter paging, failed comparison, successful retry and a delayed directory response while another field had focus; rendered asynchronous regressions. | Whole authenticated booking/payment/admin journey keyboard and screen-reader testing on the final candidate. |
| Web filters and form feedback | Existing native dialog already supplies background inertness, Escape and restoration. Result counts now have persistent polite status semantics. | Actual keyboard Enter opens filters, forward/shift Tab cannot focus underlying page controls, Escape restores Filters. Browser-required validation focuses the empty collection field. CDP accessibility tree exposes named dialog, Service select, Collection postcode and polite statuses. | Spoken output and focus order with an actual screen reader. Chrome permits a browser-chrome focus stop between dialog controls; this is not a custom uninterrupted Tab loop claim. |
| Native announcement context | Choice buttons previously exposed only the selected value. They now expose field plus selected value. Loading/count/expiry updates have polite live-region properties, and errors have assertive alert properties. | Rendered native components exercise busy, result, error and selected choice context using mocked native primitives. | Actual TalkBack/VoiceOver delivery, focus behaviour, background resume and enlarged system text in the signed candidate. Props alone do not verify spoken output. |
| Narrow web layout | At 320px and 130% root text, the unwrapped filter/count/view row and provider logo/name min-content sizing overflowed. Toolbar and provider header now wrap; card/text min-width rules allow the content to fit. | Five actual Chrome screenshots, DOM bounds and visible-control checks, including 390px light, 320px dark/130% and 1440px light. Final document scroll widths do not exceed viewport widths; measured visible form/button heights are at least 44px. | Whole-page contrast audit, all content extremes, zoom modes, other browsers and native device layout. These samples are not WCAG certification. |
| Component scheduling | Native directory rerendered every second even without a comparison; web comparison rerendered all results every second. Both now schedule one timeout at expiry, capped to the platform timer limit and rescheduled only for exceptionally long deadlines. | No timeout for ordinary browsing; one live deadline; no timer after expiry; cleanup after edit, account remount and unmount; invalid/past dates hide prices; late invalidated responses cannot schedule a timer. Native selection still checks current time when a suspended timer has not fired. | Release-candidate page metrics, realistic inventory/query counts, cold/warm backend latency and concurrent-user budgets. This change reduces unnecessary scheduling; no measured end-to-end speedup is claimed. |
| Hub structured data and old links | Marketplace-enabled /auctions returned before legacy JSON-LD and omitted the old #request-services target. The new hub now provides truthful CollectionPage, breadcrumb and four-category ItemList data and preserves that target. | Rendered flag-on/off output and decoded JSON-LD checks; the new suite reproduced the missing graph/anchor before the fix. | Actual candidate HTTP redirects, emitted metadata/crawl discovery and sitemap checks. Structured data is not an indexing guarantee. |
| Service metadata | Enabled directory/price-estimate pages retained descriptions promising legacy fixed-price quote requests. Delivery and inspection descriptions now follow the existing flag; off-state wording and canonical paths remain unchanged. | Rendered/layout metadata cases under both flag values. Collection/recovery remain intentional query variants of the delivery canonical. | Candidate response verification and search-engine indexing. Public profile indexing/privacy scope is being reviewed separately; robots/profile policy was not changed here. |

## Verification

- 79/79 rendered tests passed, exit 0 (PID44592): 14 new accessibility/expiry tests plus existing web comparison, native full journey and selected-vehicle regressions. The existing three harness changes only supply the timeout mock required by the timer change; the full journey cases are retained.
- 29/29 focused SEO/transport/inspection tests passed (PID8524), including eight new rendered cases. The new suite reproduced four failures before the three SEO source fixes (PID42788).
- Full web TypeScript exit 0 (PID41720), full native TypeScript exit 0 (PID32028).
- Independent read-only review found no additional focus, stale-response, timer cleanup or layout blocker.
- Final real Chrome runner passed, exit 0 (PID2416), Chrome 158.0.8127.89. It uses actual ServiceMarketplace, MarketplaceComparison, ResponsiveFilterPanel, AccessibleModal, ProviderCard and production styles with synthetic API responses in an isolated localhost8139 tab. No normal-app API or provider request is made. Its tab, listener and temporary bundle were cleaned.
- Git diff whitespace check passed. Temporary diagnostic screenshot and patch helper were removed.

Commands:

~~~powershell
# Repository root; root package dependencies only.
node --test scripts/test-tradexchange-marketplace-seo.test.mjs scripts/test-tradexchange-ux-canonical.test.mjs scripts/test-seo-indexing-contract.test.mjs scripts/test-seo-protected-auction-noindex.test.mjs scripts/test-tradexchange-ux-transport.test.mjs scripts/test-tradexchange-ux-inspection.test.mjs
node node_modules/typescript/bin/tsc --noEmit --incremental false
node scripts/qa/verify-marketplace-accessibility-browser.cjs

# Native package directory; native React, renderer and TypeScript dependencies.
node --test scripts/test-marketplace-accessibility.test.mjs scripts/test-marketplace-comparison.test.mjs scripts/test-native-marketplace-journey.test.mjs scripts/test-web-marketplace-vehicle.test.mjs
node node_modules/typescript/bin/tsc --noEmit --incremental false
~~~

The new SEO suite belongs in web CI; the accessibility suite belongs in mobile CI because it resolves the native React/renderer package. Workflow ownership remains with the parent checkpoint.

Evidence: [browser report](evidence/marketplace-accessibility-browser.json), [390px light filters](evidence/marketplace-filters-390-light.png), [320px dark enlarged filters](evidence/marketplace-filters-320-dark-130.png), [320px enlarged comparison fields](evidence/marketplace-comparison-320-dark-130.png), [320px enlarged provider card](evidence/marketplace-provider-320-dark-130.png), [1440px light directory](evidence/marketplace-directory-1440-light.png).

## Candidate acceptance still required

The existing public-mobile-lighthouse workflow measures performance on /, /pricing, /search and /sell. It does not measure TradeXchange routes, accessibility or SEO. Development fixture bundle timings would not substitute for release evidence and were not presented as performance results.

The bounded next candidate run should cover /auctions, delivery and inspection directory states, a representative provider profile, comparison success/unavailable/expiry, address quotation, direct booking and customer/provider status. It needs a known release build/configuration, representative eligible inventory, agreed performance/query budgets, actual keyboard/screen-reader error recovery, and observed HTTP canonical/redirect/robots/sitemap output. Native acceptance needs the signed supported-platform journeys and assistive technology observations. These dependencies remain open; this document grants no whole-criterion or percentage credit.
