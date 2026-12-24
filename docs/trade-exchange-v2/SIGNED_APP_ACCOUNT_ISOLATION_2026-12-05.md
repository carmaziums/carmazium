# Signed Android account isolation and request-list corrections

5 December 2026, Europe/London. Continues draft PR #1061. Component acceptance remains 63.21%; no compound lifecycle gate is promoted.

## Exact runtime

Signed QA workflow [47517741424](https://github.com/carmaziums/carmazium/actions/runs/47517741424) succeeded at `1ec256062b716e0f0088165aac69982bffa3794e`. Artifact 15931639802 was downloaded and its ZIP SHA256 checked against GitHub: `0660842743b650f4aedd4a909232c7b462145f299a54244988e4775a53e1f7f7`. Extracted APK SHA256 matched `1f373bc0296fc225d22ac52e33fa6ca7c9292d7c36dccdeb10a80313f550e368`; QA signing certificate matched the previous installation.

Updated only `uk.carmazium.qa` on the authorised Android emulator (900 x 1600 pixels, approximately 390dp). The production application's package path remained unchanged. Bundled JavaScript, API3110 loopback, disabled OTA, no production app links and disabled native Stripe SDK were verified in the build evidence. The existing owner session and dark preference survived the update.

The API was compiled from an exact archive of the same 1ec256062 source, using the existing disposable normal-app QA database. Routing, service eligibility and business records are synthetic. Three real authorised test logins map to prepared local identities. Unrelated account/tour/chat writes and completion-evidence/payment operations are outside this host's scope. No production data or payment mutation occurred.

## Observed normal application journeys

| Journey | Result |
| --- | --- |
| Owner dashboard in dark mode | Corrected active navigation label visibly used the lighter red. The previous numeric colour checks support this specific contrast correction; this is not a full accessibility claim. |
| Owner menu > TradeXchange > Vehicle Transport | Saved Providers loaded without `Invalid saved provider filters`. Count initially zero. |
| Find delivery providers > Save synthetic supplier | Button changed to Saved provider / Remove. This was a real authenticated write to the isolated database. |
| Force-stop QA package > normal launcher > same public service route > Manage saved providers | Count one and the saved synthetic supplier returned after cold restart. |
| Normal owner sign-out > normal staff sign-in > service route | Staff saved-provider count was zero. Owner bookmark did not cross into the staff account. |
| Staff Account menu > Work > Dashboard > My Service Requests | Server refused access: owner had not granted the service purchase permission. No business request cards were shown. |
| Same staff Account menu > Personal > Dashboard > My Service Requests | Three Personal requests were shown: collection GBP62.50, inspection GBP150.00, recovery GBP87.50. The business delivery was absent. |
| Open Personal recovery | Canonical provider-confirmed/awaiting-payment state and GBP87.50 preserved. Checkout inactive; expired response/payment deadline disclosed. Completion evidence unavailable under this isolated host, so no completion acceptance claimed. |

Read-only verification after these actions: 4 users, 4 jobs, 0 payments; saved counts owner 1, staff 0, supplier 0. Existing revoked staff grants were not changed. These observations cover fresh signed-in denial and account separation, not a full grant/revoke/payment lifecycle or every race.

## Defects found and source corrections

The denied My Service Requests screen misleadingly printed zero matching requests. Source now shows Checking requests during refresh, Request count unavailable after failure, and zero only after a successful empty response. A reset clears old cards while authority is rechecked. A denied/auth/workspace pagination response clears the previous list and cursor; an ordinary pagination network failure preserves already loaded history with its error and retry path.

The Personal request screenshot also exposed small dark red action links. The source uses a text-specific red from existing palette colours, increases the action to the existing caption size, and uses the existing text-safe error colour. Both actual light/dark styles meet 4.5:1 against their card surface; brand button fills are unchanged.

Validation: 50 native workspace/request tests passed (including seven new denial, deferred-refresh and pagination cases), plus 28 request-status/iOS/dashboard regressions. The 22 request tests are included in the 50, not additional. Native TypeScript and knowledge source verification for 136 sources passed. These source corrections postdate the installed 1ec256062 binary and still need signed-device verification.

The earlier fixed-price provider overview correction `f0d9f51b9f56a6d484d3f6ef1346b4f3dc159238` passed all 13 PR workflows. Its separate signed QA build was dispatched; it does not include the later request-list corrections above.

## Evidence and remaining scope

[Sanitized screenshots and build/database evidence](evidence/signed-normal-app-1ec256062/) contain only synthetic display records and aggregate actor counts. The Work-denied screenshot intentionally documents the old incorrect count, not the corrected source. Build metadata's original runtime-not-yet-exercised field describes artifact creation; this report records subsequent installation and observations.

Remaining work includes signed-device verification of both new screens, full owner/staff permissions and booking/completion continuity, provider configuration/publication and real routing, policy-versioned canonical processing fees and retained-refund liabilities, invoices, payouts/disputes, broader readability/performance and store/release acceptance. Production booking/payment activation and deployment remain disabled.
