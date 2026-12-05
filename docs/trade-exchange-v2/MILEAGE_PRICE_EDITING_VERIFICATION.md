# Tiered and banded mileage editing — 5 December 2026

## Scope

The existing web and native provider price editors now support the already accepted customer-leg tiered and banded mileage models. No pricing formula, provider fee, tax policy, route source or publication gate changed. This continuation replaces the earlier native report's tier/band-editor limitation; its other authority and acceptance limits still apply.

- Tiered prices apply each rate to its portion of the journey. Banded prices select one rate from the total journey distance and apply it to every mile.
- The shared draft parser follows the backend contract: 1–100 rows; positive, strictly increasing whole-mile upper limits up to 50,000; only the last row is unlimited; nonnegative integer-pence rates within the existing limit. Empty finite limits never mean unlimited.
- The UI labels the final unlimited rate explicitly. It does not require invented lower-bound fields or additional contiguity rules. Server route measurement, exact integer arithmetic and rounding remain authoritative.
- Existing prices change only after an explicit Apply replacement action. Cancel retains the original rule. Switching between methods retains a separate pending amount/schedule for each method; no model or rate is silently converted.
- A pending replacement blocks the outer save, including browser form submission, and pauses the existing fields. Applying changes only the model and its corresponding customer-leg selection; minimum, base charge, VAT, adjustment amounts/conditions and ordering are preserved.
- New tiered/banded prices require explicit minimum, base charge and VAT choices. Zero is an explicit choice. Invalid raw input remains visible and prevents applying/saving a stale valid amount.
- Unknown fields, unsupported models and depot legs stay read-only. Inspection remains fixed-only. Native owner/workspace checks, fresh-owner save authorization, atomic transportation revisions and category overrides are unchanged.
- Native explicit reload now remounts draft controls, clearing local invalid/replacement state even when the saved numeric value equals its earlier value. Same-workspace dirty refocus still preserves edits pending a fresh ownership check.

## Verification

The final focused files passed **46 distinct tests**: 13 new web mileage rendered cases, 9 existing pricing-applicability cases, and all 24 native owner-pricing cases (the existing 19 plus five tier/band cases). Coverage includes exact backend bounds, invalid finite/decimal limits, future-field preservation, isolated replacement/cancellation, per-method pending drafts, preserved non-model values, explicit new minimum/base/VAT choices and explicit reload behavior. Native tests also assert original amount fields cannot change while replacement is pending.

Full web and native TypeScript checks passed. Generated native editing-helper parity and scoped whitespace checks passed. The new rendered web test is run from mobile CI, which installs its React/test-renderer dependencies; web CI retains its pure tests and TypeScript checks. Existing CI commands remain intact.

The simple earnings preview deliberately declines tiered/banded rules and keeps its illustrative-allocation disclaimer. It does not show a misleading empty-adjustment or browser-calculated exact total for these rules.

## Rendered evidence and limits

The real web editor was exercised in a temporary local browser fixture with synthetic data. Browser interactions checked pending form-save blocking, retention of invalid `1.751` input, Cancel preservation, per-method draft retention and exactly-once Apply. Width checks found no horizontal overflow; controls were at least 44px high (57px with enlarged text).

- [320px, dark, 130% text](evidence/mileage-editor-320-dark-130.png)
- [390px, light](evidence/mileage-editor-390-light.png)
- [1440px, light](evidence/mileage-editor-1440-light.png)
- [Browser metrics](evidence/mileage-editor-browser.json)

The user-approved Android emulator rendered the actual native screen and components through the isolated offline Expo fixture at 130% system font in dark mode. The summary and replacement fields were readable without horizontal clipping. The typed invalid `10.5` limit remained visible; validation and save blocking are additionally covered by rendered tests.

- [Tiered summary](evidence/native-mileage-summary-dark-130.png)
- [Replacement and raw invalid limit](evidence/native-mileage-edit-dark-130.png)
- [Copied-source manifest](evidence/native-mileage-fixture.json)

These renders use synthetic owner/API context. They do not establish authenticated normal-app persistence, real road quotations, signed-release acceptance or publication. Native cleanup restored font scale to 1.0, removed only the owned 8095 forwarding, stopped the owned Metro process tree, removed its temporary fixture/device captures and returned Expo Go to its launcher. No 8095 listener or forwarding remained. The original installed app and session were untouched. The web fixture's owned tabs/server/build directory were closed.

## Remaining acceptance

This removes an editor gap using existing commercial terms. It does not close #1050's compound advanced-pricing/comparison criteria or change weighted completion. Hourly billing still needs a defined duration/rounding/overrun contract; capacity duration alone is insufficient. Depot legs need authoritative verified-base context and separately measured provider-specific routes, with accepted source/retention/budget conditions. Return journeys are a separate product requirement. Ordinary-app owner persistence and comparison → full-address quotation → capacity → booking evidence remain separate checks. No live-account write, payment, activation or release was performed.
