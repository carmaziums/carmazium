# Directory vehicle-condition verification — 5 December 2026

The native Find providers action now submits the visible transport vehicle condition. Previously the comparison/quotation paths submitted it but directory discovery omitted it, allowing running-only providers to appear for a visible non-running choice. Web discovery now offers an optional explicit condition filter; an empty choice keeps the existing unfiltered directory.

## Scope and behavior

- Native delivery, collection and recovery submit only a known RUNNING, NON_RUNNING or DAMAGED value; an invalid entry value stops discovery with a visible error. Inspection omits transport condition.
- Web preserves a selected condition through paging, provider navigation, session restoration and comparison prefill. Unknown restored values are removed from the query; the visible selector then shows the unfiltered choice. Clear removes the directory condition. Inspection excludes it.
- A missing directory condition leaves the comparison form's visible condition draft intact. Existing quote expiry/current-time guards remain in place.
- Existing request invalidation rejects late responses after a filter change or component remount. This patch does not change Personal/Work authority, cookies, booking ownership or the existing category-based public-directory session storage.

## Verification

The combined native-location rendered suite passed **98/98**, including **19 new condition cases** in `carmazium app/carmazium app/scripts/test-marketplace-condition-filters.test.mjs`. The combined run also includes accessibility, comparison, native journey and web vehicle handoff suites. It covers all three transport categories × three conditions, paging, inspection exclusion, invalid condition rejection, provider quotation handoff, restored/cleared/unknown web filters, explicit comparison prefill and late response rejection. Account tests use keyed remounts; they are not independent acceptance of the app's full account-switch lifecycle.

Both root web and native TypeScript checks passed with `--noEmit --incremental false`. Diff whitespace checks passed.

The actual Chrome runner `scripts/qa/verify-marketplace-condition-browser.cjs` passed on the current real web components with a synthetic read-only API. It observed NON_RUNNING in the outgoing directory query and comparison selector, keyboard Enter opening/applying the dialog, dialog naming, background focus exclusion, Escape focus restoration, summary/error focus and preservation of newer keyboard focus. Five captures at 390px light, 320px dark with 130% text and 1440px light had zero measured horizontal overflow. The narrow dialog scrolls vertically.

Evidence: [browser report](evidence/marketplace-condition-browser.json), [390px filter](evidence/marketplace-condition-filters-390-light.png), [320px filter](evidence/marketplace-condition-filters-320-dark-130.png), [comparison](evidence/marketplace-condition-comparison-320-dark-130.png), [provider](evidence/marketplace-condition-provider-320-dark-130.png), [desktop directory](evidence/marketplace-condition-directory-1440-light.png). The runner closed its owned tab, loopback fixture and temporary build files.

The synthetic browser adapter does not calculate backend eligibility. These checks prove component serialization, visible handoff and stale-response behavior; they do not claim physical-device verification, live routing, publication, checkout, or full acceptance closure. Backend condition validation/filtering already exists and was not changed in this slice.

## Loading layout

`MarketplaceEntry.tsx` now reserves one viewport height in its URL-dependent Suspense loading status. Two root SSR tests in `scripts/test-marketplace-loading-layout.test.mjs` actually suspend the URL hook and verify the loading status and reservation for delivery and inspection. This addresses the footer entering the initial viewport during hydration observed in the isolated production baseline. The before/after production measurement is documented separately; these structural checks alone do not prove a CLS result.
