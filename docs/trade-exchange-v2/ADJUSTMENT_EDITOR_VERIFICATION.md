# Charge, discount and VAT editor verification

Date: 5 December 2026. Scope: owner pricing controls on web and native.

Owners can add, edit and remove supported fixed charges and fixed or percentage discounts, including their label, amount, explicit applicability, charge minimum treatment and discount timing. Draft changes require Apply or Cancel; incomplete drafts cannot be included in a service save. Editing preserves existing IDs, unrelated fields and legacy applicability until the owner explicitly completes it. Unsupported or future rule shapes remain read-only.

The shared helper enforces the existing backend limits and uses integer pence / basis points. It adds no pricing policy. Web creation now requires an explicit VAT treatment for fixed and simple mileage prices as well as tiered and banded prices. Native supports isolated edit/apply/cancel controls for existing VAT settings.

## Verification

- Web/shared: 52 tests passed across the four suites below (20 new adjustment cases, 10 existing editing, 13 mileage editor, 9 applicability). The 20 adjustment cases also passed after the final focus/readability change.
- Full web TypeScript check passed after the final source edits.
- Native: the native implementer separately verified 43 rendered provider pricing / pricing page tests, native TypeScript and shared mirror parity. This is not device evidence.
- Shared mirror check passed; working diff has no whitespace errors.
- Actual Chrome fixture passed Apply/Cancel, no mutation before Apply, invalid raw amount retention across fixed/percentage changes, removal of the matching applicability binding, explicit discount timing, explicit new mileage VAT, initial focus and focus return.
- Light 390px, dark 320px with 130% text, and light 1440px captures had no horizontal overflow. Measured visible text/select/button controls were at least 44px high; checkbox labels use 44px rows. The narrow light and enlarged dark screenshots were visually inspected.

The authoritative backend engine is exercised for the adjustment order, minimum and VAT calculation. The fixture includes a £120 minimum, a £25 included charge, a 10.01% discount and 20% VAT: before-minimum gross is £144.00 (fee £12.96 / provider £131.04); after-minimum gross is £134.99 (fee £12.15 / provider £122.84). Legacy missing bindings, amount bounds, inspection restrictions and unsupported/malformed rows are covered.

## Reproduce

From the repository with its existing dependencies:

```sh
node --test scripts/test-trade-marketplace-adjustments.test.mjs scripts/test-trade-marketplace-editing.test.mjs scripts/test-trade-mileage-editor.test.mjs scripts/test-trade-pricing-applicability.test.mjs
node scripts/sync-native-pricing-editing.mjs --check
npx tsc --noEmit
```

The optional browser check requires an already running local Chrome debugging endpoint on port 9223 and an available local port 8139:

```sh
node scripts/qa/verify-pricing-adjustments-browser.cjs
```

The portable runner bundles the actual component and project CSS using already installed webpack, TypeScript and PostCSS. It uses synthetic in-memory state, rejects application API calls, opens only its own new tab, and closes that tab/server and removes its temporary build. It waits for the project theme transition before capturing screenshots. It does not start or stop Chrome, use an account, publish, create a booking, or call Google/Stripe.

Evidence:

- [Browser interaction report](evidence/adjustment-editor-browser.json)
- [390px light](evidence/adjustment-editor-390-light.png)
- [320px dark, 130% text](evidence/adjustment-editor-320-dark-130.png)
- [1440px light](evidence/adjustment-editor-1440-light.png)

## Remaining acceptance

This proves component behavior, shared calculations and the isolated browser layout. It does not prove authenticated owner persistence, publication, the normal comparison-to-booking journey, a physical native device, live routing, commercial activation or production release. Provider base-leg selection controls and unsupported hourly policy remain outside this slice. No overall completion percentage is changed by this document.
