# Quotation and capacity lifecycle verification — 3 December 2026

Continues draft PR #1061. Main's approved Android 145 download record (#1074, `6df4801f`) was preserved through merge `d9a00270113137f1e4e9b823cecf4f63747d3114`; this work does not publish an app or activate the marketplace.

## Corrected behaviour

The existing web postcode/address calculators and capacity controls now prevent duplicate requests before React rerenders. A changed account, provider, quotation, date or address invalidates the corresponding pending result. Failed availability refreshes remove old windows and price acceptance. Starting another address calculation removes the previous address-specific booking controls, including when the recalculation fails.

Only an address-specific quotation with a strict server reservation flag can check capacity. Returned availability must match the requested UK date and contain valid windows. Holds must match the quotation, date, window and expiry. Booking navigation must match the returned customer job and agreed amount exactly; external URLs, traversal and unrelated job paths are rejected. Every new hold/booking checks expiry at action time, independently of the display timer. Expired holds can still be released.

An interrupted hold response can be recovered by repeating the same request. After a booking attempt, vehicle details are retained for the existing server idempotency check. An interrupted booking can still be recovered after the hold expires; the server permits retrieval of an existing booking and rejects creation from an expired hold. Invalid registration/details are rejected before freezing the recovery payload. The server remains authoritative for ownership, publication, insurance, capacity, immutable prices and payment state.

The existing components and profile/account identities are reused. No new dashboard, account, business profile or rating system was introduced. Native discovery, comparison and quotation are still unfinished: tracing those paths exposed these existing web lifecycle gaps, which were corrected first.

## Verification

- Rendered quotation/direct-booking/dashboard/completion/service regressions: **157 passed**, including **26 new quotation lifecycle tests**. These are one overlapping suite, not 183 tests.
- Web TypeScript passed. Reviewed knowledge source fingerprints: **118 verified**, no knowledge-policy change required.
- Actual Chrome rendering of the production components and CSS through an isolated loopback fixture: 320, 390, 768 and 1440 CSS pixels in light and dark mode, plus 390-pixel dark mode at 130% text size. No horizontal overflow; minimum measured text contrast **5.80:1**; minimum input/action control height **48 px** (62.4 px with enlarged text).
- Browser interactions exercised date/window selection, accepted price, capacity hold, failed release retaining the hold, and successful retry/release. No external network requests or uncaught browser exceptions occurred in the final run.
- Measurements wait for the existing theme transition to settle and convert browser colour values through canvas so both RGB and OKLCH CSS colours are measured correctly. This verifies settled light/dark states, not every animation frame.

The browser fixture uses synthetic authentication and API replies, with CSP blocking external connections. It does **not** establish new authenticated browser/native acceptance, real routing, physical handover, payment or bank settlement evidence. No production/stage database, accounts, credentials, configuration or store release was changed.

## Reproduction and evidence

Run `node scripts/quotation-browser-fixture.mjs` from the repository, then `node scripts/verify-quotation-browser.cjs` with the authorized laptop Chrome debugging endpoint available at port 9223. The fixture listens only on loopback port 3114. Stop it after verification. The checker creates its own tab, exercises only the fixture, and saves measurements/screenshots with source hashes.

- [Measurements and source hashes](evidence/quotation-browser.json)
- [Light mobile](evidence/quotation-light-390.png)
- [Dark mobile](evidence/quotation-dark-390.png)
- [Light desktop](evidence/quotation-light-1440.png)
- [Dark desktop](evidence/quotation-dark-1440.png)

Overall verified weighted acceptance remains **47.95% complete / 52.05% remaining**. No compound acceptance issue is closed or credited by these hardening tests. Production bookings and live marketplace payments remain disabled.
