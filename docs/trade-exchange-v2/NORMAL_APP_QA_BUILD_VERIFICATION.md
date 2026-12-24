# Isolated normal-app Android QA build route

Verified locally on 2026-12-05. This is build infrastructure verification, not a signed-app acceptance result.

The existing `.github/workflows/carmazium-android-offline-qa-apk.yml` keeps its default `read-only` preview behavior. Its explicit `normal-loopback` dispatch builds the normal application/navigation tree with bundled release JavaScript and Android debug signing. It requires `refs/heads/feat/tradexchange-direct-bookings` and an exact, matching, lowercase 40-character `expected_sha`; wrong event, branch, SHA or mode fails before SDK setup. The normal mode skips the workflow's automatic emulator install job.

| Property | Normal QA value |
| --- | --- |
| Android identity / scheme | `uk.carmazium.qa` / `carmazium-qa` |
| API | `http://127.0.0.1:3110` on the device |
| Public auth project | `https://bwtnzmevjlowwronylxm.supabase.co`, development profile's public anon role only |
| Identity admission | Existing isolated API host's real Supabase UUID allowlist and exact QA database guard; no user IDs/passwords/tokens bundled |
| JavaScript | Bundled `assembleRelease`; no Metro or Expo Go dependency |
| Signing | Android debug keystore; verifier compares its public certificate fingerprint with the APK signer |
| OTA / production App Links | Disabled / removed |
| HTTP | Default denied; one exact `127.0.0.1` exception without subdomains |
| Push | Existing explicit local-QA disable flag enabled |
| Native Stripe SDK | Synthetic public key; Google Pay disabled |
| Hosted checkout | Separately controlled by the isolated server; this build does not enable or prove it |
| Architectures | `arm64-v8a` and `x86_64` |

The pure preparation helper clones the manifest, removes inherited Google services files and production signing/development options, explicitly disables the installed Expo dev-client plugin's generated scheme, rejects dynamic `app.config.*` and unknown plugins, disables OTA, and validates the fixed auth project/anon role. The actual checked-in manifest passes these checks. No local `app.json`, `package.json`, EAS profile or normal entry source was changed.

Only in the dispatched CI checkout, preparation writes a small `normal-qa-entry.js` wrapper and points that checkout's package entry at it. The wrapper freezes a public source SHA/API marker and then requires the unchanged `index.js`, retaining normal theme initialization and navigation. It contains no account data or network operation. Evidence records both the generated wrapper hash and unchanged original entry hash. A different original `main` is rejected.

The workflow verifies generated Gradle has only debug signing. After compilation, the verifier checks the signed package, exact debug certificate, bundled source SHA/environment, both ABIs, compiled OTA/link/network policy and generated entry hashes. The compiled manifest's network resource ID must match the named policy's single default direct file value in `aapt dump --values resources`. The verifier inspects that unique actual ZIP entry, including shortened resource filenames; aliases, qualified/multiple configurations and non-system trust anchors are rejected. It emits `normal-app-qa-evidence.json`, an APK SHA-256 and `CarMazium-Normal-QA-Android.apk` in the seven-day `CarMazium-Android-Normal-QA` artifact. Its runtime status explicitly remains “Not yet installed or exercised.”

## Local checks

- `node --test scripts/test-normal-app-qa-build.test.mjs`: **58/58 passed** after the generated-scheme correction and sanitized diagnostic coverage.
- Coverage includes dispatch/ref/SHA and malformed input rejection, real-manifest pure preparation, no local writer, public-auth allowlist, generated entry preservation/immutability, plugin callbacks, loopback policy, compiled XML sibling isolation, resource-reference binding, system-only trust anchors, wrong signer/package/OTA/links/source/environment/ABI rejection, and parsed workflow default/no-auto-install behavior.
- Tests use synthetic signer/XML/bundle fixtures for APK verification. They do **not** claim an actual compiled APK has passed these checks.
- The current native product typecheck is recorded separately in [NATIVE_BOOKING_RETURN_VERIFICATION.md](NATIVE_BOOKING_RETURN_VERIFICATION.md). This build slice does not change native product TypeScript.

## Reviewed next steps, not performed by this change

After the branch checkpoint is pushed and reviewed, dispatch the existing workflow against that branch with `qa_mode=normal-loopback` and its full exact SHA. Inspect the signed artifact evidence before installation. Any later installation must target only `uk.carmazium.qa`; preserve installed `uk.carmazium.app` version 145. Device loopback requires a separately coordinated `adb reverse tcp:3110 tcp:3110` to the guarded normal QA host. No workflow step performs that mapping or installs the normal build.

Actual signed cold start, login, booking Back/return, interrupted-response recovery, accessibility, account switching and force-stop/reopen journeys are still required. Hosted sandbox checkout/manual app resumption requires its separate isolated-server plan. Automatic App Links, native payment SDK return, physical-device behavior, production release signing and store acceptance are not established by this route. R8 remains disabled for this QA-only build, matching the existing optional-Stripe-bridge workaround. No production rollout, flag activation or acceptance-percentage credit is implied.

## First dispatched build and verifier correction

[Run 47486060279](https://github.com/carmaziums/carmazium/actions/runs/47486060279), exact source `b96d3f2445825c33867fd338110a4d2cdc5d9c97`, passed the dispatch/configuration guards, native typecheck, Expo prebuild, generated debug-signing check and Gradle release compilation (13m 6s). APK signature verification and package-name inspection also passed. The final verifier then stopped because the literal ZIP entry `res/xml/normal_qa_network_security.xml` was absent. No artifact was uploaded; the normal emulator job was skipped and no installation occurred.

Resource-path optimization is a possible cause; the actual packaged path was not retained by that failed run and has not been observed. The correction resolves the named compiled policy to its actual ZIP entry using AAPT's resource values, retaining exact ID binding and the full policy checks. Ten new tests use AOSP-format value dumps, shortened paths and malformed/ambiguous alternatives. These are format fixtures, not a recovered APK. A new exact-source build must pass the complete verifier before signed runtime acceptance can begin.

## Second dispatched build and generated-scheme correction

[Run 47490239477](https://github.com/carmaziums/carmazium/actions/runs/47490239477), exact source `d338c8b7b92e0edcaa6e3abe9de665d08b72a3bf`, completed Gradle release compilation in15m47s and passed signature/package checks. The resource resolver now confirmed the actual compiled mapping `0x7f160005 -> res/UY.xml`. The next guard rejected a missing QA scheme or unexpected incoming link. No approved APK artifact or installation resulted; the failed run did not retain its compiled manifest.

An actual isolated Expo Android prebuild reproduced a concrete source cause. Its MainActivity VIEW/DEFAULT/BROWSABLE filter contained both `carmazium-qa` and `exp+carmazium-normal-qa`. The outbound HTTPS query was a separate manifest-level queries element and was already excluded by the verifier's application-scoped search. Removing an explicit expo-dev-client entry did not suppress Expo's automatically applied installed plugin; that plugin defaults addGeneratedScheme to true.

The QA preparer now adds exactly `['expo-dev-client', { addGeneratedScheme: false }]` after removing inherited dev-client options. It leaves the verifier's accepted scheme list unchanged. A second real isolated prebuild, with identical source inputs/template/dependencies and only the reviewed preparer correction, produced MainActivity with only `carmazium-qa`; the separate outbound HTTPS query and disabled OTA setting remain. Regression cases cover inherited string/options forms, query ownership, rejection of the extra generated incoming scheme and diagnostic redaction.

Evidence: [before generated manifest](evidence/normal-qa-d338-prebuild-manifest.xml), [corrected generated manifest](evidence/normal-qa-d338-fixed-prebuild-manifest.xml), [prebuild provenance and cleanup](evidence/normal-qa-generated-scheme-prebuild.json). Both runs used the installed Expo54.0.38 cached template and expo-dev-client6.0.21, `prebuild --platform android --no-install --template <cached-template>`, disposable source snapshots and dependency junctions. No SDK, dependencies or services were installed. Template, source lockfile, preparer and manifest hashes are recorded. The normal app configuration is unchanged and both owned snapshots were removed.

The verifier now writes `qa-apk/normal-app-qa-diagnostics.json` when compiled resource/manifest verification fails. It preserves manifest element ownership and selected component/scheme/network attributes, the compiled network policy structure, the named QA resource declarations and safe package/activity badging fields. Arbitrary metadata values, unrelated resource strings, bundle bytes, APK bytes and credentials are omitted. The verifier still throws on failure; this diagnostic is not an approved build artifact. The workflow must upload only that diagnostic JSON on a failed normal-loopback verification, never the rejected APK.

Local proof is Android prebuild source generation, not a Gradle-merged/signed APK result. No local Android SDK or Gradle cache was available, and the failed CI APK was not retained. The corrected exact-source CI build must still pass the full unchanged link/network/signing/source guards before signed runtime acceptance can begin.
