# Provider pricing conditions — 5 December 2026

The existing web service-settings editor now lets a provider explicitly choose when each existing supported charge or discount applies: every booking, selected vehicle types, or supported vehicle conditions. The same rule remains attached to its existing category or inspection package, with transportation shared settings and category overrides preserved.

Opening or saving an untouched legacy rule does not create automatic applicability. After the first explicit choice, the form requires a choice for every configured adjustment and at least one type/condition for a selected-vehicles rule. The backend remains the authoritative strict validator. No existing amount, ID, minimum rule, discount timing, VAT treatment or publication setting is inferred or removed.

Unsupported hourly/depot-leg/model or future condition shapes remain read-only. Inspection creates only type/every-booking choices; previously saved condition restrictions are shown for explicit removal, with unselected condition options disabled. Non-running/damaged condition controls do not claim to enable those vehicle services. New charge amounts or new discount policy are outside this bounded editor change.

The shared web contract now includes optional applicability and optional server-returned quotation itemization (including the snapshotted minimum) and comparison unavailable-price count. The native mirror is regenerated from that source. This is contract parity, not a new native provider pricing manager. Native pricing-management UI and normal authenticated provider save/readiness journeys remain open.

## Verification

- 19 focused checks passed: 9 new pricing-applicability helper/rendered cases plus 10 existing marketplace editing tests. Cases cover unchanged legacy data, explicit partial migration, required missing choices, empty matches, unsupported-shape preservation, independent copying/category overrides, truthful previews and inspection restrictions.
- Web TypeScript passed after the editor change. Shared native contract generation and `--check` passed after the final contract fields were added. Final combined application checks are recorded separately by the coordinating work.
- The existing earnings preview refuses adjusted rules and displays no calculated split for them; it does not calculate an assumed applicable total.
- Actual local Chrome/React interaction verified: legacy untouched; a first partial choice blocks form submission without defaulting the discount; all explicit choices allow submission. This was a synthetic in-memory form with no application/API/authentication/payment connection.
- Project CSS was rendered at 390 px light, 320 px dark with 130% text, and 1440 px light. Automated layout checks found no horizontal overflow; selectable rows and selects measured at least 44 px high. The 390 px light and 320 px dark/enlarged screenshots were visually reviewed and remained readable; all three screenshots are retained.
- Explicit Web Listing CI path/run lists include the new provider test. Mobile Listing CI path/run lists include the customer itemization test owned by the separate customer-display change.
- The owned browser tab was closed; the loopback fixture was shut down and its two temporary launcher scripts removed. Existing tabs, services and account sessions were retained.

## Evidence

- [Browser interaction/layout results](evidence/pricing-applicability-browser.json)
- [390 px light](evidence/pricing-applicability-390-light.png)
- [320 px dark, 130% text](evidence/pricing-applicability-320-dark-130.png)
- [1440 px light](evidence/pricing-applicability-1440-light.png)
- [Focused regression](../../scripts/test-trade-pricing-applicability.test.mjs)

No gate credit, production changes, published provider settings, live payments, commit or push is claimed by this component verification. The full advanced-pricing/universal-comparison criteria remain open.
