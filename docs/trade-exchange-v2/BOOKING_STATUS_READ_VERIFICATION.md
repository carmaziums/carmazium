# Direct booking status read verification

Verified locally on 5 December 2026. This slice changes status presentation only; it does not change booking actions, financial mutations, feature flags or production configuration.

## Reproduced issue

For an ACCEPTED direct booking, both the customer/provider job-list metadata and booking-detail response treated every latest event other than REQUESTED as confirmation. Missing, unknown or contradictory events could therefore report AWAITING_PAYMENT, and detail could advertise paymentAvailable when sandbox flags were enabled even though checkout independently rejected the booking.

The new regression suite against the unchanged implementation produced **24 expected failures and 10 passes** (34 total; process33396, exit1). The failures cover12 invalid canonical combinations through public list/detail service methods.

## Resulting behavior

A shared read-only resolver now recognizes:

- AWAITING_PROVIDER only for PROVIDER_CONFIRMED mode, latest REQUESTED event, and null acceptedAt.
- AWAITING_PAYMENT only for known INSTANT or PROVIDER_CONFIRMED mode, latest CONFIRMED event, and a valid stored acceptance timestamp.
- Missing, unknown or inconsistent ACCEPTED state keeps directBooking true, omits directBookingStatus in list JSON, and returns STATUS_UNAVAILABLE with a review message in booking detail. Payment and confirmation availability are false.
- Existing non-ACCEPTED work/payment lifecycle statuses, agreed amounts, participant history and unpaid cancellation controls are retained. Creation flags being off does not hide historical obligations.

The web/native list work consumes the missing-status fallback separately. Existing direct-booking detail panels already render an unrecognized status neutrally and respect the server eligibility flags.

## Validation

**124/124 tests across five suites passed** (process14976, exit0):

- marketplace-booking-status.spec.ts:34 new public read regressions.
- marketplace-legacy-compatibility.spec.ts.
- marketplace-booking-cancellation.spec.ts.
- marketplace-payment-failure.spec.ts.
- marketplace-purchase-staff-boundary.spec.ts.

Backend TypeScript passed (process38012, exit0). Diff whitespace validation passed.

These are deterministic application-service/API read tests with mocked persistence and Stripe boundaries, not a new HTTP, real identity-provider, database, device or Stripe-network acceptance run. They verify both customer/provider lists, participant detail, valid modes, missing/unknown/contradictory events, timestamp consistency, disabled creation flags and preserved historical statuses. No Stripe method, financial mutation, database clone or temporary runner was used.

## Files

- backend/src/services/marketplace-booking-status.ts
- backend/src/services/marketplace-booking-status.spec.ts
- backend/src/services/marketplace-bookings.service.ts
- backend/src/services/services.service.ts
- backend/src/services/marketplace-legacy-compatibility.spec.ts

The existing compatibility fixtures now include the actual booking mode and acceptance timestamp. Their assertions were not relaxed. Broader commercial, payout and release gates remain separate.
