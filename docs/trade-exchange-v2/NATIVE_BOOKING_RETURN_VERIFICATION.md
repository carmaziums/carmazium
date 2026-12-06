# Native confirmed-booking return state

On 5 December 2026, the normal Android application showed enabled **Recover direct booking** and **Release hold** controls after a verified booking succeeded and the customer returned with Back. Both handlers stopped at the completed-request guard, leaving controls that appeared usable but did nothing.

`NativeCapacity` now stores the verified job ID before the initial navigation callback. Its completed state replaces hold/recovery controls with a booking-created notice and **View booking**, which only navigates to that verified job. It remains available after quotation expiry. Retained callbacks cannot navigate after the account/quotation scope unmounts. Lost or mismatched booking responses retain the existing recovery flow until a successful response is verified.

Verification:

- Before the fix, the existing rendered journey harness failed the new assertion: “Successful booking must remove recovery controls” (process33492, exit1).
- After the fix, **61/61** tests passed: 41 native journey tests (six new success/recovery cases), nine request-deadline/first-address tests, and 11 comparison tests (process2940, exit0).
- Cases cover expired quotations, navigation without extra HTTP, inert retained book/release callbacks, stale View callbacks after account change/unmount/address edits, mismatched responses, and interrupted-response recovery.
- Full native TypeScript passed after the concurrent shared-contract sync (process37396, exit0); the subsequent combined native check also passed (process12576). Diff whitespace checks passed.

Only `NativeQuotation.tsx` and `test-native-marketplace-journey.test.mjs` changed for the fix. These checks use rendered components with synthetic API/native boundaries. The normal application bundle has **not yet been refreshed to verify this fix**, and this note does not claim signed-build, emulator-return or physical-device acceptance. No automatic retry, cancellation, extra HTTP request, payment, production flag or deployment was added.
