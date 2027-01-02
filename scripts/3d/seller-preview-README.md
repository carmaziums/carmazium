# Local seller component review

This separate QA harness bundles the actual `VehicleDamageMapper`, `ThreeDVehicleViewer`, `ReferenceVehicleViewer`, marker helpers and `sellerDamageEvidence` helpers. It does not add an application route or change a production component.

It includes all 20 original model choices, explicit legacy/manual-only/unsupported states, the real add/edit/remove controls, flat draft JSON persistence and restoration, and the real save-envelope preparation. The optional saved-record viewer receives serialized records through the actual marker helper. Schema 2 remains a local fixture in this harness; this does not activate the feature on any server.

## Build outside the repository

Use the existing repository dependencies. If `esbuild` is unavailable, install its pinned QA-only copy in a separate tooling directory. Do not change the application package manifests or lockfiles.

```sh
npm install --prefix /tmp/carmazium-seller-qa-tooling --package-lock=false --no-audit --no-fund --ignore-scripts esbuild@0.25.12
CARMAZIUM_QA_TOOLING_DIR=/tmp/carmazium-seller-qa-tooling node scripts/3d/seller-preview-build.mjs --out /tmp/carmazium-seller-qa-build
CARMAZIUM_QA_SELLER_BUILD=/tmp/carmazium-seller-qa-build node scripts/3d/seller-preview-server.cjs
```

Review `http://127.0.0.1:8766` in the existing review browser. The server always binds to loopback. Set `CARMAZIUM_QA_SELLER_PORT` to choose another port. It accepts only GET and HEAD and never forwards a request.

The build may be copied to the isolated laptop worktree's external QA directory; the static server only needs Node and the existing asset directories. The build contains its local decoder resources. Rebuild after component changes. `/__qa/build-info` records the actual component hashes and build time. The build rejects live Supabase, API-client, authentication and payment imports.

Use `--no-sourcemap --minify` for a smaller transfer build. A copied server may use `CARMAZIUM_QA_REPO_ROOT` to locate the isolated checkout, or set `CARMAZIUM_QA_V2_DIR` directly to the immutable original GLB directory. Set `CARMAZIUM_QA_SELLER_BUILD` to the unpacked build directory in either case. No asset bytes are changed or embedded in the preview bundle.

## Existing legacy assets

The sparse cloud checkout may omit the three older GLBs. Set `CARMAZIUM_QA_LEGACY_DIR` to an existing authorized local directory containing `2020_volkswagen_polo__jetta_va3.glb`, `2023_volkswagen_polo_gti.glb`, and `bmw_x7_m60i.glb` when reviewing legacy geometry. Missing assets remain unavailable; no substitute geometry is used. `/__qa/status` and the resource-availability panel report which files exist.

## Deliberate environment adapters

- `next/dynamic` uses React lazy/Suspense; `next/image` uses a local image element. The actual editor and viewer implementations are unchanged.
- Supabase `uploadImage` returns a clearly fictitious permanent-looking URL. The image adapter displays that URL from the loopback fixture route. There are no clients, keys or storage requests in the stub.
- **Attach local fixture photo** sends a labelled generated PNG through the real file-input handler and real compression helper. Only the final storage call is stubbed. It is not proof of end-to-end upload, ownership checks or storage permissions.
- The old viewer's external city HDR request is replayed using a small neutral lighting fixture served locally. This is an environment fixture, not a replacement vehicle asset. An optional Draco decoder is served from the installed Three.js package. All other external fetches are blocked; CSP also restricts connections and images to local/data/blob resources.
- Drafts are written only to `carmazium:qa:seller-damage:local-fixture-v1` on the loopback origin. No real seller draft keys, users, payments or listing APIs are used.

## Review sequence

1. Start an original-model fixture, tap an actual surface or choose a named panel, select a type, enter a description, attach the local fixture photo, and save the entry. Repeat with a custom interior area.
2. Edit and remove entries through the actual mapper controls. Confirm that an unfinished entry prevents fixture changes and draft saving.
3. Save local draft JSON, reload it, then refresh the page. Compare IDs, photos, exact points and schema/model references in the visible JSON. Prepare the save envelope, including an empty schema-2 report.
4. Load the historical record fixture. Save it untouched and verify its original type string, `MODERATE` size, unknown coordinate fields and ID remain intact. Then make an explicit edit and verify only the intended fields change.
5. Start manual-only, unknown-schema and unknown-model fixtures. Manual-only supports named entries without a mesh. Unsupported states retain their original evidence and block prepared writes. Local draft storage remains available to preserve the raw fixture.
6. Enable the saved-record viewer, inspect its pins, use view/zoom controls, and check narrow/mobile layouts. Verify legacy assets are actually available before claiming legacy geometry coverage.

The visible save-envelope and source-data panels are the review evidence. `window.__sellerDamageQa` also exposes diagnostic state, fixture upload events, external-request blocks, resource remaps and errors for the local review runner. It does not provide a shortcut for making editor changes.

For the crowded-marker and maximum-entry regression, use **Load 100 coincident transporter marks**. This visibly labelled synthetic fixture puts 100 distinct records at one verified model-panel anchor. At a narrow viewport, check that the grouped 44px marker stays within the viewer, every numbered entry can be selected, and existing entries remain editable while adding a 101st entry is blocked. Exercise the real viewer retry after a deliberately lost local WebGL context or an intercepted local GLB failure; the surrounding report and unfinished entry must survive. These remain isolated component checks, not live listing uploads or mobile-device performance measurements.
