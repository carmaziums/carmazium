# Operating-base web verification

Verified on 5 December 2026 in the existing laptop checkout. This records the web evidence-management interface; it does not establish real premises, enable radius coverage or complete release acceptance.

## Scope

The existing Business & Payments section shows one private operating-base panel for the selected owner business. The existing administrator provider detail page supports private proof review, exact-revision decisions and withdrawal of the current approval. Owner history retains withdrawal reasons after a newer submission.

Owners explicitly confirm that they are at the premises, request a device-reported location and consent to reuse existing private address proof. No map/geocoder request, manual coordinate entry, client coordinate persistence or new proof upload is introduced. Administrator review remains an explicit human decision.

Both panels reject stale account, role, capability and workspace callbacks. Ambiguous submissions, reviews and withdrawals reload the current record without automatically replaying a write. Withdrawal uses a separate unchecked confirmation, a reason and the current revision/review version; earlier approval history is retained.

## Automated checks

- 25 focused rendered operating-base tests passed, including device permission/freshness/bounds, source revision conflicts, private proof link safety/expiry, stale callbacks, duplicate writes, withdrawal and retained private history.
- The existing administrator evidence tests passed. The final directly affected run passed 29/29 after readability corrections.
- The broader run passed 65/65, including existing provider/settings regressions and 12 mileage editor cases.
- Ten web host/legacy-route checks passed.
- Full web TypeScript check passed.
- After clarifying the radius-approval explanation, the final focused run passed 48/48: 25 operating-base cases, 4 existing administrator-evidence cases, 6 web/native provisional-radius disclosure cases and 13 mileage-editor cases.
- Mobile CI explicitly runs these operating-base, administrator-evidence, radius-disclosure and mileage-editor tests; web CI path filters include the new web panels and hosts.

## Actual Chrome fixture

The actual owner/admin components, shared Button and application CSS were bundled into an isolated local fixture in laptop Chrome. Authentication, API responses, proof URLs and geolocation were synthetic; the fixture blocked external connections and changed no business data.

All 12 scene/viewport combinations passed after the corrections:

| Scene | Viewports |
| --- | --- |
| Owner with earlier withdrawal history |390px light;320px dark with 130% text;1440px light |
| Administrator evidence review |390px light;320px dark with 130% text;1440px light |
| Current approval withdrawal form |390px light;320px dark with 130% text;1440px light |
| Withdrawn approval result |390px light;320px dark with 130% text;1440px light |

No horizontal overflow was observed. Action buttons measured at least 48px high. Checkboxes measured 24px square inside labels at least 48px high. Select/textarea text measured 16px normally and 20.8px with enlarged text. Keyboard Tab moved from the reason to the confirmation and withdrawal button. The selected address labels were shortened after visual inspection found clipping at 320px; explicit checkbox dimensions corrected small global checkbox styling.

Evidence: [browser metrics](evidence/operating-base-browser.json), plus the 12 `operating-base-*.png` screenshots in the evidence directory. The fixture tab, server and temporary build directory were closed after completion. These screenshots precede a later explanatory-text correction: both panels now state that an approved operating base is required for radius coverage and that publication and other eligibility checks still apply. The controls and styles are unchanged; the corrected text was covered by the final rendered tests.

## Limits

These checks use synthetic proof and location data. They do not prove real-device location accuracy, premises ownership, a real administrator's corroboration, signed storage access, production behavior or commercial/release readiness. Backend authorization and evidence invalidation are covered by the separate operating-base service tests. Approval alone does not publish services; a radius consumer and all service eligibility checks remain separate.
