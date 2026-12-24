# Native owner service-price editing verification — 2026-12-05

## Scope

The existing My Services / provider workspace now opens one native Service prices route. It manages draft prices on the existing business account, without creating another profile or dashboard. The provider-drafts feature flag remains unchanged. No publication, production deployment, real-account update or payment was performed.

This is an owner-only slice of #1050/#1055. It does not establish provider-staff pricing permission or close the normal-app, release, commercial or complete advanced-pricing acceptance gates. The weighted completion register is unchanged.

## Authority and data preservation

- Before private capability/draft requests, a fresh `/users/me` response must match the current authenticated user and the selected owned dealer workspace, or the existing contractor provider context with its owned business. The canonical dealer/contractor `userId` relationship is checked; a contractor profile ID is never compared to the user ID.
- Personal and employer/staff workspaces do not fetch private prices. A business owner who also belongs to someone else's staff remains eligible only in the exact owned context. Existing staff job capabilities confer no pricing grant.
- Scope version, user and workspace are checked across the entire asynchronous sequence, before later requests and before accepting results. Account/workspace changes remount and discard the old context. Inactive handlers cannot write.
- Refocus verifies ownership before revealing prices. A dirty draft, including invalid raw money text, is retained while hidden. A failed recheck keeps it hidden; a later successful check can reveal the same draft. Unsaved navigation and delayed alert actions recheck scope and activity.
- Saves recheck current ownership. Inspection uses the existing offering/revision API. Transportation uses the existing atomic shared-settings API with all three expected revisions. Responses must match the capability, category and exact next revisions. An uncertain save locks editing until an explicit reload; no mutation is retried.
- Shared transportation prices retain service-specific overrides. Owners can edit a separate category price or explicitly return that category to its shared price. Coverage, availability, package facts and unrelated overrides are preserved.

## Supported controls

Fixed or customer-road-mile prices, base/call-out amounts and minimum booking charges are editable. Existing VAT settings are displayed; creating an absent price requires an explicit VAT choice and, when relevant, a rate. The UI makes no tax-status determination.

Existing charges and discounts retain their IDs, amounts and minimum/discount ordering. Owners explicitly choose Every booking or Selected vehicles for every adjustment. No untouched legacy adjustment is silently changed to Every booking. Inspection offers vehicle-type choices; existing unsupported condition restrictions remain visible and removable. Unsupported models, depot legs or future metadata remain read-only. Pricing conditions do not confer approval for non-running or damaged-vehicle services.

The native slice does not add hourly, tier/band, depot-route or package-definition editors, charge/discount creation, publication or staff pricing delegation. Those are not implied by a successful draft save.

## Checks

- 19 new focused tests passed in `test-provider-pricing.test.mjs`: canonical ownership and workspace separation; contractor linkage; stale/foreign/duplicate responses; atomic revisions and preserved overrides; fresh-owner save checks; feature-off entry; invalid money; duplicate submission and uncertain-save lock; explicit adjustment choices; scope/blur suppression; navigation protection; inspection restrictions; unsupported-rule preservation; raw-text retention across refocus; failed recheck retention; explicit VAT creation.
- 16 existing partner-service and provider-layout regression tests passed. Total unique tests across the three files: **35**. The last focused rerun covered all 19 new cases.
- Full native TypeScript passed. Both native shared-contract and generated editing-helper parity checks passed. The fixture syntax and scoped whitespace checks passed.
- Mobile CI includes the new test file, source/fixture path filters, generated-helper parity and fixture syntax checks.

## Android emulator visual evidence

The user-approved Android emulator (`emulator-5554`) rendered the actual native screen and controls in a separate Expo Go fixture. Its owner/API context and business data were synthetic and offline; it did not exercise real authentication or the normal application server.

- Light mode, normal text: [screen](evidence/native-pricing-light.png).
- Dark mode, 130% system font: [invalid input](evidence/native-pricing-dark-130.png).
- Typed `1.751`, pushed another native stack screen, returned: the exact invalid text and validation remained after refocus — [retained draft](evidence/native-pricing-refocus-130.png).
- Native choices selected Vans and Running: [conditions](evidence/native-pricing-conditions-130.png). The untouched discount kept Save disabled — [incomplete choices](evidence/native-pricing-incomplete-130.png).

Labels, money inputs and native choices were readable without horizontal clipping in the inspected light/dark views. The [fixture manifest](evidence/native-pricing-fixture.json) records the copied sources used for those renders. Subsequent nonvisual review tightened refocus hiding, failed-recheck retention and synchronous navigation guards; the 19 focused tests cover those final refinements. These screenshots are not evidence of a signed/current release binary or a real end-to-end booking.

Cleanup was verified: font scale restored to 1.0, only the owned 8095 forwarding removed, Metro stopped with no 8095 listener, four owned temporary fixture directories and device screenshot/XML copies removed. Expo Go returned to its launcher. The original installed CarMazium app and session were untouched.

## Remaining acceptance

Run the normal application owner flow against the authorized QA backend, including real draft persistence/reload and workspace switching, then the applicable signed/current Android release-candidate checks. Complete the wider advanced-pricing, location, comparison-to-booking and commercial gates independently. Android emulator evidence is an accepted test environment; a physical Android phone is not a compulsory additional gate.
