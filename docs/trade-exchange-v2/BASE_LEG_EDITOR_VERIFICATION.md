# Provider base-leg editor verification

Date: 5 December 2026. Scope: explicit owner controls for the existing transport mileage contract.

Web and native now offer the three supported journey parts for single-rate, progressive and whole-journey mileage pricing. Every nonempty unique subset is accepted, including provider-only journeys. New mileage rules and fixed-to-mileage replacements require an explicit selection. Existing mileage selections, including their order, survive rate and model changes; applying fixed pricing explicitly clears them.

Selected verified road distances are summed once. The existing mileage rate, tiers or band applies to that combined distance. The additional base/call-out charge and minimum/adjustment/VAT order are unchanged. No mileage-basis or minimum-includes-base policy was added.

## Draft protection

Existing journey selections use an isolated Apply/Cancel draft. Empty selections cannot apply, and pending drafts block service saves and competing pricing edits. Switching through fixed pricing before applying retains mileage choices. Cancel leaves the original rule intact.

Apply uses the latest parent values and callbacks, preserving newer unrelated amounts, VAT, pricing versions and other fields. Conflicting changes to the source legs or replaced model are rejected. Invalid raw money text remains visible after a separate leg edit. Unsupported model fields, unknown/duplicate/missing legs and future applicability policies remain read-only. Inspection stays fixed-only.

## Verification

- Web/shared: **61 tests passed**: 19 leg tests, 20 adjustment tests, 13 mileage editor tests and 9 applicability tests. The leg suite covers all seven subsets across all three mileage models, exact preservation, malformed inputs, explicit creation, Apply/Cancel, conflicting updates and retained Apply handlers.
- Full web TypeScript check, shared/native mirror parity and diff whitespace check passed.
- Native: **55 rendered provider-pricing tests passed**, including 17 new cases. These cover all seven subsets across three models, provider-only rules, explicit transitions, current-parent preservation, conflicts, competing drafts, stale Save callbacks, inspection and accessibility focus return. Full native TypeScript passed.
- Independent read-only review of shared/web and native changes found no additional implementation blocker.
- Actual Chrome interactions passed using the real web component and project CSS. Empty drafts blocked Apply/save; unrelated amounts and invalid text survived; focus returned after Apply; Cancel preserved selections; replacements preserved or explicitly cleared legs; new rules had no preselected customer leg.
- Four screenshots had no horizontal overflow: 390px light, 320px dark with 130% text, 1440px light, and a new unselected rule at 390px. Visible text/select/button controls measured at least 44px; checkbox rows use a minimum 44px target. Narrow light, enlarged dark and new-choice screenshots were visually inspected.

The backend pricing engine was exercised without routing calls. With selected distances of 10, 20 and 30 miles, the combined distance is 60 miles: a £1.25 single rate produces £75 service cost; progressive £2 up to 50 miles and £1 thereafter produces £110; the equivalent whole-journey band produces £60. A provider-only 10-mile selection remains valid and its configured minimum applies once.

## Reproduce

With the existing native dependencies installed, these repository-root suites resolve React, ReactDOM, renderer and TypeScript from the native package only:

```sh
node --test scripts/test-trade-pricing-legs.test.mjs scripts/test-trade-mileage-editor.test.mjs scripts/test-trade-marketplace-adjustments.test.mjs
```

The applicability suite uses the existing root dependencies:

```sh
node --test scripts/test-trade-pricing-applicability.test.mjs
node scripts/sync-native-pricing-editing.mjs --check
npx --no-install tsc --noEmit
```

The optional browser runner requires the repository's installed web dependencies, a Node runtime with global WebSocket support, an existing local Chrome debugging endpoint on 9223 and a free localhost port 8139:

```sh
node scripts/qa/verify-pricing-legs-browser.cjs
```

It bundles the actual component using installed webpack/TypeScript/PostCSS, uses synthetic in-memory state, rejects application API calls, opens only its own tab and closes that tab/server and removes its temporary build. The final run completed with exit code 0 and cleanup confirmed. The older adjustment browser runner was updated to make its now-required mileage selection explicitly.

Evidence:

- [Chrome interaction report](evidence/base-leg-editor-browser.json)
- [390px light](evidence/base-leg-editor-390-light.png)
- [320px dark, 130% text](evidence/base-leg-editor-320-dark-130.png)
- [1440px light](evidence/base-leg-editor-1440-light.png)
- [New explicit choice, 390px](evidence/base-leg-new-choice-390-light.png)

## Limits

Native verification uses React test-renderer with native primitives and API calls mocked. Browser verification is an isolated component fixture. Neither proves authenticated owner persistence/reload, publication, the normal comparison-to-booking journey, Android or physical-device behavior, or paid route activation.

Backend feature flags, approved operating-base checks, quota readiness, supported categories and publication/quotation validation remain authoritative. No flags, live Google calls, quota settings, bookings, payments or production settings changed. This document does not change overall acceptance credit.
