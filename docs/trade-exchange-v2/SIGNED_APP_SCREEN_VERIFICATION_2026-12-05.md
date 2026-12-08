# Signed Android request and provider screen verification

5 December 2026. Draft PR #1061. Component score remains 63.21%; no payment or production readiness claim.

## Exact build

Workflow [47522229895](https://github.com/carmaziums/carmazium/actions/runs/47522229895), source `6531143415a67a9b43911f52fd30528f497d12e3`, artifact 15934535384, passed the compiled APK isolation guard.

- ZIP SHA256: `80171bfefedbdeb98d90c47551625ae49640c7b76236ceab8710cdfb1391a9dc`.
- APK SHA256: `e3fdaef52fa24964f76d1c836d9b9242127a4c9fc7197d99bd323a6efee1d126`.
- Signing certificate SHA256: `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`.

Updated only `uk.carmazium.qa` on the authorised laptop emulator, 900x1600 pixels (approximately 390dp). Existing production package path was unchanged. Bundled JavaScript, loopback API3110, disabled OTA, no production App Links, disabled native Stripe SDK and cleartext limited to 127.0.0.1 were checked before installation. The signed-in staff session and dark preference survived.

The backend remains the archived `1ec256062` implementation against `carmazium_native_normal_app_qa_20261205`. Its 15:15 UTC lease is 45 minutes. Business data, provider approvals and routing are explicitly synthetic; authentication uses the existing authorised test identities. Payments remain off. This binary predates the new provider fee-consent interface.

## Observed journeys

| Journey | Observed result |
| --- | --- |
| Staff Work > Dashboard > My Service Requests | Owner permission denial, no business cards, and corrected “Request count unavailable.” The revoked grant was not restored. |
| Same account > Personal > Dashboard > My Service Requests | Three personal requests returned: recovery GBP87.50, inspection GBP150, collection GBP62.50. Business delivery was absent. The lighter dark-mode action links were visually inspected. |
| Normal appearance change to light > restart | Existing signed-in account and Personal workspace retained. |
| Normal sign-out > owner visible sign-in > Provider Dashboard | Fixed-price My services overview. No competitive Find jobs feed. Two synthetic approved capabilities, zero awaiting confirmation, three assigned active jobs and GBP0.00 released were shown. |
| Provider overview > Service prices | Existing synthetic owner business and draft transportation pricing loaded; saving/publication disclaimer visible. No price or publication write was performed in this continuation. |

These checks verify the previously pending signed-device request-list and provider-overview corrections. They do not complete continuous checkout, completion, real eligibility/routing, every role/device, screen-reader or all enlarged-text acceptance. Unrelated dashboard checks are deliberately outside the isolated host; their failure messages are not treated as accepted modules.

Evidence: [denied Work](evidence/signed-normal-app-653114341/staff-work-denied.png), [Personal requests](evidence/signed-normal-app-653114341/staff-personal.png), [provider overview, light](evidence/signed-normal-app-653114341/provider-overview-light.png).

Scrolling the provider overview exposed the new 9% plus processing-fee disclosure and retained-refund-fee responsibility, with historical amounts preserved. The full visible paragraph was inspected in light mode. See evidence/signed-normal-app-653114341/provider-fee-disclosure-light.png. Build evidence's runtime-not-yet-exercised field describes artifact creation; this report records the subsequent installation and observations.
