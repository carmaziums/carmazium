# Native reference viewer review

This is an isolated, loopback-only harness for the native schema-2 HTML and message protocol. It includes no application API, authentication, listing writes or external models. The HTML is the actual native `viewer-v2.html`, assembled by the actual `composeNativeReferenceHtml` helper with the checked-in Three169 bundle. The host substitutes only the React Native message transport and native overlay buttons.

## Build and run

From the repository root:

```sh
node scripts/3d/build-native-viewer-preview.mjs --out /tmp/carmazium-native-reference-review
node /tmp/carmazium-native-reference-review/server.cjs
```

The output folder is self-contained. Copy that folder to the review laptop and run its `server.cjs` with Node; it requires no npm install. The server binds **127.0.0.1:8768**. `CARMAZIUM_NATIVE_QA_PORT` overrides the port. Review it in the already selected browser tab; the scripts never launch a browser.

`build-info.json` records native runtime source hashes and all 20 model hashes. The builder checks every copied GLB against the immutable generated catalogue. It does not regenerate assets or alter the source checkout.

## Operator sequence

1. Select each model. Wait for **Ready · [model] · Three169** and a matching `modelReady` bridge event. Compare the shape with its model label.
2. Use **Phone 320 × 280**, **Portrait 320 × 500**, and **Wide**. Select Fit, Front, Left, Right, Rear and Top. The complete model should fit after each view or resize; zoom should remain usable.
3. With **Enable surface marking** checked, briefly tap a visible surface. One temporary exact entry should appear with its canonical panel, view, schema 2 and saved model ID in the event log.
4. Drag away and back, tap empty space, or use a multi-pointer gesture. These must not add entries. Uncheck marking and confirm taps cannot add entries.
5. **Load all panel anchors** creates labelled approximate QA entries. Rotate the motorcycle and transporter: genuine intervening geometry should hide rear pins while open frame gaps remain transparent. The button is explicit because production viewers show only saved evidence.
6. Select an entry or pin. The matching number should highlight. Each pin and action has a minimum 44px target.
7. **Send incomplete model** must report failure while retaining the existing entry list. **Reload selected asset** must create a new session and recover. **Lose WebGL context** must also retain the list and recover after reload.
8. **Probe a stale bridge session** must log `staleSessionRejected: true`. Change model and confirm old pins/entries do not appear on the new model.

All entries and selections are temporary browser fixtures. No photo or damage evidence is written to a service.

## Actual runtime API

The native component supplies a fixed configuration containing `sessionId`, `schemaVersion: 2`, `modelId`, `assetRevision`, byte size, immutable bounds and the model's canonical panels. Every command's first argument is that session ID.

| `window.CMReference` method | Remaining arguments |
|---|---|
| `beginModel` | Exact count of 64KB base64 chunks |
| `appendModelChunk` | Ordered zero-based index, base64 chunk |
| `finishModel` | None; validates bytes, parses and validates geometry |
| `setState` | `{ pins, editable, revision }`; a nondecreasing state revision binds projection and tap responses |
| `setView` | `overview`, `front`, `left`, `right`, `rear` or `top` |
| `zoom` | Distance factor from 0.5 to 2 |
| `setActive` | Boolean; suspends rendering and cancels gestures when false |
| `dispose` | None; stops work and releases geometry, materials and controls |

`viewerReady`, `modelReady`, `viewerError`, `surfaceTap` and `zonePositions` messages always include session/schema/model/asset revision. Ready messages identify Three revision `169`. Tap and projection messages also include `stateRevision`; the native validator rejects stale revisions, invented pin IDs, invalid coordinates and mismatched panel views. Rich taps use the separate `onReferenceSurfaceTap` callback, never the legacy point-only callback.

## Automated proof

```sh
node --test scripts/test-native-reference-viewer.test.mjs
```

The suite runs the actual HTML geometry/protocol kernel with the **checked-in Three169 GLTFLoader**, decodes all 20 native assets, checks actual semantic ray hits, projected camera corners and motorcycle/transporter triangle occlusion. It also exercises transfer failures, gesture cancellation, stale bridge messages, bounded asset caching, the actual native dispatcher and native component callbacks.

The unchanged legacy Three bundle SHA-256 is:

```text
4eab62d9f4a743443fd84cfe213cff3d18c2c755eb71f0b2544a85125369ed44
```

The legacy HTML, decoder and three legacy GLBs have additional frozen-hash assertions in that suite. Chrome evidence covers the HTML/runtime and protocol; it does not replace Android/iOS WebView, touch, lifecycle or store-build evidence.
