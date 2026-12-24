# Native marketplace booking verification — 3 December 2026

## Implemented in existing draft #1061

The existing native Services screen now opens Find → Compare → Calculate → Book when the separate `EXPO_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED` flag is explicitly enabled. Its default remains disabled. No production configuration or store binary was changed.

The native directory covers delivery, collection, recovery and inspection, with published provider information, grid/list views, pagination, server-calculated comparison totals and inspection package scope. Selection carries journey inputs into the existing canonical business identity, reloads the current published revision and uses the existing overall account rating and review endpoint. Sharing uses the canonical profile URL and selected service. No second profile, KYC or rating system is introduced.

The calculator obtains an expiring server quotation, reprices full addresses, checks dated capacity, requires explicit price acceptance, holds capacity and creates a direct booking. Its callback targets the existing customer job screen. It preserves server-authoritative prices, same-request recovery and account/navigation request guards. It does not create competitive service bids.

Existing service entry links and canonical profile service links resolve to this flow only behind the flag. Guest sign-in retains edited journey inputs. Existing historical jobs and the disabled-flag legacy routes are preserved. Complete auction/retail context handoff, saved providers and coordinated cutover remain separate unfinished requirements.

The shared web contract is generated into native with only the public environment-variable prefix changed. `scripts/sync-native-trade-marketplace.mjs --check` detects drift.

## Actual authenticated Android booking

Four category journeys passed on BlueStacks through the actual native marketplace components, real Supabase customer login, application bearer guard, Nest catalogue/profile/quotation/reservation/booking controllers and local PostgreSQL transactions.

| Category | Comparison | Full-address booking | Service date | Final state |
|---|---:|---:|---|---|
| Delivery | £60.00 | £62.50 | 14 December 2026 | Awaiting provider confirmation |
| Collection | £60.00 | £62.50 | 14 December 2026 | Awaiting provider confirmation |
| Recovery | £60.00 | £62.50 | 21 December 2026 | Awaiting provider confirmation |
| Inspection | £200.00 | £200.00 | 14 December 2026 | Awaiting provider confirmation |

The first two transport bookings filled the shared 14 December window. Recovery correctly displayed no remaining capacity and succeeded after selecting 21 December. Capacity was not increased to make the test pass.

Independent database reads verified four distinct bookings, one request event each, completion policy 1, address-specific quotation snapshots and exact agreement between saved quotation and booking prices. All four remained unconfirmed by the provider and had **no payment record**. The legacy job status field is ACCEPTED, but acceptedAt remains null and the booking lifecycle is AWAITING_PROVIDER.

[Sanitized database evidence](evidence/native-marketplace-authenticated-bookings.json). Screenshots use the prefix `native-marketplace-http-*-dark-`; the final delivery comparison capture includes the settled action label. An earlier capture taken before the Android text paint completed is excluded from visual acceptance.

## Isolation and limits

The host uses a separate local `carmazium_native_marketplace_qa` copy of the previously preserved UI database. It began with 16 historical jobs and ended with 20. The source copy and `carmazium_release_stage` were not modified. The four new local records are retained as evidence.

Accounts were existing authorised accounts. Credentials and bearer tokens were used in process memory. The native session was cleared after its local sign-out request. No account was created, no key was created or rotated, and no production account, profile, schema, policy or application setting was changed.

Eligibility, local copied profile approval, vehicle details, future service windows, addresses and road responses were synthetic. Transport comparison used a synthetic 48-mile route and full-address quotation used 50 miles. This is not actual road or geographic acceptance.

The actual marketplace components ran inside a separate Expo Go QA host with a small real-login form and HTTP adapter. The production app's complete navigation/authentication shell and customer job screen were not exercised by this host. Navigation into the existing job screen is separately covered by rendered tests. This run did not include Checkout, completion evidence, code generation, customer confirmation, settlement, physical devices or store binaries. Earlier authenticated policy-1 browser/native completion evidence remains separately documented and is not added to this run.

The HTTP host imports only selected real controllers/services. It does not import AppModule, schedulers, email/push senders or Stripe. Payments are disabled. No private storage object or money movement was created in this run. Original application identity `uk.carmazium.app` was preserved.

## Reproduction

- Build the existing backend from the intended source head before starting the isolated host. A stale local compiled backend was detected and rebuilt during this run.
- Prepare a disposable local copy named `carmazium_native_marketplace_qa`; preserve the historical source.
- Supply existing authorised public Supabase configuration, the local DATABASE_URL and explicit existing-account allowlist through process environment. Never commit credentials.
- Set `TRADE_NATIVE_HTTP_QA=1` and run `node backend/scripts/native-marketplace-qa-host.cjs`. It refuses remote databases, the historical stage and missing account/configuration guards before connecting.
- Native component fixture: from the native application directory, run `node scripts/marketplace-emulator-fixture.mjs --http --dark`. Its HTTP target is loopback 3106; Metro uses 8091. Sign in using an existing authorised account.
- Network-disabled visual fixture: run the same script without `--http`; add `--phone` for a 390 dp content width and `--dark` for the dark palette. Metro uses 8090. Restore emulator settings and remove owned connections after testing.

## Final local checks and readability

- The final related rendered/navigation regression run passed **182 tests**, with no failures or skips. This total includes the new native journey cases and existing dashboard, quotation, completion and navigation regressions; it is not added to earlier overlapping totals.
- Native TypeScript passed. Backend build passed after rebuilding stale local output. Shared marketplace contract parity, fixture syntax and **118** reviewed knowledge fingerprints passed.
- Five isolated-host guard tests passed: opt-in, remote database, preserved historical database, project and account-allowlist rejection before connecting.
- Actual emulator checks passed light and dark palettes with **130% text** and a **390 dp content column**. The native modal uses the emulator's full 600 dp width. Synthetic visual-fixture delivery bookings completed in both themes.
- Screenshots and Android hierarchy measurements are saved as `native-marketplace-{light,dark}-phone130-*`. Picker close/option controls and all five review-star buttons measured at least **48 dp**. Text, wrapping, full-address inputs, price acceptance, hold/release and booking controls were visually checked.
- This final readability run uses synthetic in-memory APIs and blocks external traffic; it is separate from the four authenticated HTTP/database bookings above.

## Acceptance accounting

This closes the previously missing authenticated native comparison-to-booking evidence for the four categories, within the stated isolated-host limits. It does not close the broader compound criteria in #1050, #1052, #1054 or #1055. Real routing, full application Checkout/completion continuity, actual staff, physical devices, commercial/payout requirements and coordinated cutover remain open.

Weighted acceptance remains **47.95% complete / 52.05% remaining**. No production deployment, migration, marketplace/live-payment activation or store release is claimed.

## Cleanup

Final light/dark fixture source hashes match the checked source. Owned fixture servers and ADB reverse connections on 8090, 8091 and 3106 were removed; no listeners remained. The emulator font scale was restored to its original 1.0. Owned temporary fixture workspaces and runner scripts were removed. The four new disposable-database bookings remain available as evidence. [Source hashes and cleanup](evidence/native-marketplace-fixture-verification.json).

## Vehicle-specific self-collection correction

The director's screenshot exposed a legacy transport-form option that appeared even when no vehicle purchase had been selected. The existing form now offers self-collection only for a linked purchase with a non-empty listing identifier. Standalone delivery/collection/recovery keeps only provider transport choices. Old standalone drafts containing `self` restore a normal provider form; choosing a self-collection plan still creates no job, takes no payment and does not mark the vehicle collected. Existing purchase collection/receipt controls remain intact.

The targeted native run passed **51 tests**, including five new standalone/invalid-context/saved-draft cases and the existing purchase collection, directory, deep-link and marketplace journey cases. This overlaps the earlier broader run and is not added to it. The source fix is in the draft PR; an installed released APK will not change until a separately approved release.
