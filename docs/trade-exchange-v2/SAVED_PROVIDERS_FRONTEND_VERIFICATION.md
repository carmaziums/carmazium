# Saved providers: shared contract and web verification

Recorded 5 December 2026 against parent checkpoint `d338c8b7b92e0edcaa6e3abe9de665d08b72a3bf` plus the source hashes in `evidence/saved-providers-browser.json`. This note covers shared API helpers, the generated native contract and web controls. Backend persistence/authentication evidence is separate in `SAVED_PROVIDERS_BACKEND_VERIFICATION.md`; native controls and normal authenticated journeys are separate work. No acceptance percentage changes follow from this note.

## Behavior and scope

The existing marketplace page now offers explicit Save/Remove controls outside each provider-profile link, an account-only Saved search/comparison filter and a compact management disclosure. The saved key is the canonical lowercase `ProviderOffering.businessId` (DealerProfile ID), never the business owner's user ID or an offering revision ID. Bookmarks belong to the signed-in person's account and are not shared with the selected business.

Guests use the existing sign-in return route. There is no automatic save after sign-in. The Saved selection is memory-only and does not enter a quotation, booking, journey URL or session-storage payload. Server Saved endpoints perform filtering before ranking/pagination; the client does not filter one public result page locally.

The management disclosure lists at most 20 own saved IDs per page. It uses a business name only from current public result rows. Other entries use a neutral numbered label and “Details are not shown in the current results”; all remain individually removable without resolving hidden provider details. The client retains no private provider profile cache.

A controller shared by duplicate provider cards synchronously excludes duplicate writes for one business while allowing independent businesses. Writes carry `expectedActorId`; results bind to the current scope object and monotonic generation. Old responses, unmounted callbacks and retained A→B→A handlers cannot change a newer account scope. Uncertain writes disable another write to that business until explicit successful refresh. Refresh cannot race a pending mutation. Failed/unfinished account loading never grants access to private Saved views.

The shared parser rejects malformed, duplicate, noncanonical or over-500 Saved IDs. Native generation adds existing API-client `expectedActorId` options to new private Saved reads/writes and 30 seconds to Saved comparison. The ordinary comparison's existing 30-second override is preserved. No generic API-client behavior, authentication logic, global timeout, quotation timeout or other endpoint has changed.

## Meaningful verification

- **63/63 rendered/shared regressions**, exit 0, PID28544: 19 new Saved cases plus 44 existing condition, comparison and accessibility cases.
- **10/10 server-render checks**, exit 0, PID37776: eight existing loading/category cases plus two pending-directory layout-reservation cases.
- Web TypeScript exited 0, PID39580. Native TypeScript for the generated contract exited 0, PID27400; generated native source was unchanged after that check.
- Shared/native contract equality check passed. Scoped `git diff --check` exited 0.
- Independent read-only review by radius_coverage found no remaining blocker.

The retained A→B→A write handler regression first failed (PID42760, one unintended write), then passed after binding the handler to its rendered scope. Tests also cover late private reads, sign-out from Saved mode, same-cycle duplicate/uncertain writes, pending-write refresh exclusion, cap handling, exact DTOs, saved-filter isolation and anonymous management entries.

Actual Chrome 158 component-fixture run **PID36320 exited 0**. It used the real web components/shared helpers with synthetic auth/API adapters on an owned loopback server and tab. Keyboard Save made exactly one actor-bound PUT without following the card link; Save was outside the link. The fixture exercised 20-entry management pagination, removal, uncertain-write blocking and explicit read-only refresh. Actor replacement and sign-out hid private entries without automatic writes.

Five screenshots were captured and visually inspected: 390px light management, 320px dark at 130% text management, 320px dark long-name provider card, its separate Save/Remove controls, and 1440px light management. All measured controls were at least 44px high and no measured control/page overflow remained. An initial narrow-layout pagination overflow was corrected with a two-column mobile control row and separate page count. Final captures explicitly reopen the disclosure after refresh and show its last page.

The owned Chrome tab, localhost8141 server and temporary bundle were closed/removed. No real application/provider HTTP request, sign-in, storage, Google, payment, publication or booking action occurred.

## Local loading-space correction

The marketplace outer container reserves one viewport height. A local `contents lg:block lg:w-72 lg:shrink-0` wrapper reserves the existing desktop filter width before its shared responsive panel hydrates. Mobile dialog behavior and the shared panel are unchanged. Actual server rendering of delivery and inspection with an unresolved panel verifies the reserved container and pending state. This fixes the specific layout-space omission measured on d338; a new production performance measurement remains separate.

## Repeatable commands

From the native app directory:

```text
node --test scripts/test-web-saved-providers.test.mjs scripts/test-marketplace-condition-filters.test.mjs scripts/test-marketplace-comparison.test.mjs scripts/test-marketplace-accessibility.test.mjs
node node_modules/typescript/bin/tsc --noEmit
```

From the repository root:

```text
node --test scripts/test-marketplace-loading-layout.test.mjs
node scripts/sync-native-trade-marketplace.mjs --check
node node_modules/typescript/bin/tsc --noEmit
node scripts/qa/verify-saved-providers-browser.cjs
```

The Chrome command requires the existing authorized local CDP endpoint on port9223 and an exclusive foreground window. It creates/closes only its own tab and fixture resources. Existing condition browser/test fixtures gained a narrowly scoped loading-auth adapter so they continue exercising public discovery without an AuthContext or external auth client.

## Files and evidence

Shared/web source: `src/lib/tradeMarketplace.ts`, `src/lib/useSavedProviders.ts`, `scripts/sync-native-trade-marketplace.mjs`, generated `carmazium app/carmazium app/src/lib/tradeMarketplace.ts`; marketplace `ProviderCard.tsx`, `ProviderSaveButton.tsx`, `SavedProvidersManager.tsx`, `ServiceMarketplace.tsx`, `MarketplaceComparison.tsx`.

Verification: native `scripts/test-web-saved-providers.test.mjs` and fixture-only changes to `scripts/test-marketplace-condition-filters.test.mjs`; root `scripts/test-marketplace-loading-layout.test.mjs`, `scripts/qa/verify-saved-providers-browser.cjs` and fixture-only changes to `scripts/qa/verify-marketplace-condition-browser.cjs`.

Evidence: `evidence/saved-providers-browser.json` and five `saved-providers-*.png` captures. This is component, contract and browser-layout evidence; it does not claim authenticated server persistence, native Saved acceptance, physical-device coverage, deployment or completion of the compound #1054 criterion.
