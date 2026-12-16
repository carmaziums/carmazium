# Transport vehicle condition frontend verification

Verified locally on 5 December 2026. This note covers the owner configuration UI and shared frontend helpers. Backend persistence, publication and admission evidence is recorded separately in `TRANSPORT_VEHICLE_CONDITIONS_BACKEND_VERIFICATION.md`.

## Result

Owners can explicitly select transport vehicle conditions through the existing web service settings and native provider pricing screen. The optional configuration is `transportVehicleConditions: { version: 1, supported: [...] }`, using unique, nonempty selections from `RUNNING`, `NON_RUNNING` and `DAMAGED`. An absent field retains running-only behavior. Inspection exposes no condition control.

Shared-settings adoption preserves each existing category's meaning. If shared defaults support additional conditions while a legacy category has no field, the helper writes an explicit `{ version: 1, supported: ['RUNNING'] }` override for that category. JSON serialization therefore cannot discard an undefined override and silently broaden support. Copies are independent. Unsupported versions, malformed declarations and extra fields remain intact and block editing/saving; they are not converted to legacy defaults. Returning a service to shared conditions requires an explicit owner action.

A retained Save callback race was reproduced on both web and native: withdrawing a condition and invoking the previous Save callback in the same React update cycle dispatched one request with the preceding broader selection. Both regression tests failed before the fix. Synchronous draft revision checks now prevent that request; a fresh Save persists the narrower selection. Both tests pass in the final suite.

## Completed checks

| Check | Result |
| --- | --- |
| Native-app `node --test scripts/test-transport-vehicle-conditions.test.mjs` | 15 passed |
| Native-app `node --test scripts/test-provider-pricing.test.mjs` | 55 passed after the final save-guard change |
| Repository-root `node --test scripts/test-trade-marketplace-editing.test.mjs` | 10 passed |
| Repository-root `node node_modules/typescript/bin/tsc --noEmit --incremental false` | Exit 0 after final source changes |
| Native-app `node node_modules/typescript/bin/tsc --noEmit --incremental false` | Exit 0 after final source changes |
| `node scripts/sync-native-trade-marketplace.mjs --check` | Passed |
| `node scripts/sync-native-pricing-editing.mjs --check` | Passed |
| Owned-file `git diff --check` | Passed |

The 15 new cases exercise shared adoption on both frontend helper copies, malformed/future values, the actual web manager's condition-only save and reload, inspection exclusion, the actual native screen and owner API client, per-service overrides and explicit reset, specialist-only support, owner identity rechecking, stale workspace callbacks, failed-save retry prevention, and the two retained Save regressions. An independent source review found no blocker in the helper, control and save-guard changes.

## Source scope

- `src/lib/tradeMarketplace.ts` and `src/lib/tradeMarketplaceEditing.ts`, with their generated native counterparts.
- `src/components/tradexchange/marketplace/TransportVehicleConditionsEditor.tsx` (new).
- `src/components/tradexchange/marketplace/ServiceConfigurationEditor.tsx`.
- `src/components/tradexchange/marketplace/TransportSettingsEditor.tsx`.
- `src/components/tradexchange/marketplace/ProviderServiceManager.tsx`.
- `carmazium app/carmazium app/src/components/tradexchange/NativeTransportVehicleConditions.tsx` (new).
- `carmazium app/carmazium app/src/screens/main/ProviderPricingScreen.tsx`.
- `carmazium app/carmazium app/scripts/test-transport-vehicle-conditions.test.mjs` (new).

## Evidence limits

These are local React runtime and helper tests. The new suite loads the actual web manager, native screen, shared helpers and native owner API client, but controls API responses and account/workspace fixtures; unrelated price widgets are stubbed in that suite. The separate 55-case pricing suite checks the existing native pricing editors. This frontend evidence does not demonstrate authenticated HTTP persistence, publication, physical-device rendering, deployed behavior, provider insurance suitability or real-money activity.

No staff QA host, live data, production flags, service approval, KYC rules, commercial surcharge policy or account settings were changed. No device reload, deployment, charge or refund was performed for this frontend slice. The existing approval and server admission checks remain authoritative.
