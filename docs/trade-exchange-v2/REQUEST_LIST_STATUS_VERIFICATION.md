# Direct-booking request list status verification

Date: 5 December 2026.

A provider-confirmed marketplace request can have legacy ServiceJob status ACCEPTED while its booking is still REQUESTED. The native customer and provider lists previously labelled that state "Awaiting payment"; the customer list also said "Continue to payment". The detail screen correctly waited for provider confirmation.

The existing shared serviceRequestViews helper and its identical native copy now interpret the server's directBookingStatus metadata. Customer and provider native list badges and the shared web JobListCard use that helper. The web customer list's existing requestNextStep call receives the same correction.

| Recorded list state | Status label | Customer list action |
| --- | --- | --- |
| ACCEPTED + AWAITING_PROVIDER | Waiting for provider confirmation | View booking status |
| ACCEPTED + AWAITING_PAYMENT | Provider confirmed — awaiting payment | View booking status |
| ACCEPTED direct booking + missing, unknown or contradictory metadata | Booking status unavailable | Check booking status |
| Paid, work in progress or terminal job | Existing lifecycle label | Existing lifecycle action |
| Legacy non-direct job | Existing legacy label | Existing legacy action |

Direct list actions only navigate to detail. Lists do not contain checkout eligibility and do not promise that checkout is available. Provider confirmation waiting is excluded from the customer's Action needed filter. An awaiting-payment booking remains an action to review. Paid and terminal stages override stale pending metadata. Unknown job strings use a neutral fallback, including strings that match object prototype properties.

## Verification

- 15 web/shared tests passed: 11 actual shared-card/helper cases plus 4 existing dashboard/request-filter regressions.
- 37 native rendered tests passed: the customer request and provider parity suites, including real card rendering and detail-navigation assertions for REQUESTED, CONFIRMED, paid, cancelled, expired, unknown/missing metadata and contradictory fields.
- Full web and native TypeScript checks passed; shared helper copies match and diff whitespace checks passed.
- Read-only review of related lists confirmed both web customer/provider lists share JobListCard. Their detail screens already use the dedicated direct-booking panel. No extra list renderer required changes.

Reproduce from the repository with its existing dependencies:

```sh
node --test scripts/test-service-request-status.test.mjs scripts/test-tradexchange-ux-dashboards.test.mjs
```

From the native application directory:

```sh
node --test scripts/test-customer-jobs-parity.test.mjs scripts/test-partner-service-parity.test.mjs
```

These are rendered component tests with APIs and navigation mocked. They do not claim a new normal-app/device acceptance run. No API3110, Metro, database, payment or production settings were changed. Backend canonical-event hardening is a separately owned companion change; the list consumes its existing metadata contract.
