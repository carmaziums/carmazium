# Original vehicle reference models — rollout evidence and constraints

Owner decision, 2 January 2027: expanded shapes apply to genuinely fresh listings after activation. Existing listings, pre-activation drafts and inherited damage keep their legacy geometry and interpretation. The accepted progress register is `CarMazium_3D_Vehicle_Shapes_Assessment_2027-01-02.md` in the owner's Library.

## Data foundation

The additive migration has no backfill or new-version default. New fields are nullable. Null/missing/1 is legacy, 2 is the expanded schema, and other values are unsupported. Asset revision suffixes such as `motorcycle-v1` do not determine the schema version. The server assigns immutable model identity; client create intent cannot rewrite an existing listing. See `backend/docs/damage-model-versioning.md` for the API contract.

Foundation evidence at commit `dd57fd6736d8843fcd075cb9f515eba4632c590c`:

- Focused independent backend run: 7 suites, 231 tests passed.
- Combined client data and legacy-viewer regressions: 129 tests passed.
- Web, native and backend TypeScript checks passed.
- Actual PostgreSQL 17.12 rehearsal preserved two synthetic legacy listings and one damage record, including all pre-existing IDs, coordinates and photographs, across the real migration. All three guarded damage database integration tests passed.
- Independent review found and verified the correction of malformed numeric schema values becoming null through JSON storage. They now persist as unsupported sentinel 0.

These batches overlap. They are not a cumulative count of unique tests. They do not establish final viewer, deployment or upload-test completion.

## Original assets and inspection

Source and validation live in `scripts/3d/`. New assets live in `public/assets/3D/v2/`; native packaged copies use `carmazium app/carmazium app/src/assets/3d/v2/`. Legacy assets are retained unchanged.

Conventions are glTF +Y up, +Z front, +X right, metres, centered X/Z and bottom Y=0. Stable node extras identify semantic damage areas. Multi-material meshes may be children of the tagged node, so raycast selection must walk ancestors to find `damageZoneId`.

The geometry verifier reads the actual GLB container and geometry, checks dimensions/orientation/budgets, validates panel anchors with surface raycasts, and checks native byte parity when packaging is required. It cannot establish appearance by itself. Actual-asset rendered views and browser interaction are separate visual evidence.

`node scripts/3d/serve-preview.cjs` serves a loopback-only model review page. It has no database, authentication or application routes. `CARMAZIUM_QA_THREE_DIR` can point at an existing pinned Three.js installation on the review laptop. Review through the already running authorised browser; do not launch another browser or replacement context for this task.

The complete original catalogue contains 20 model families and 530 physical damage areas. The shared presentation registry is generated from the actual asset manifest, and the native GLB copies are byte-identical to the web files. Model-specific manual areas cover unmodelled interiors without inventing precise surface coordinates. A touring caravan has a living area and no cab; the convertible's visible open cabin is distinct from its exterior underbody.

Run `node scripts/3d/build-model-registry.mjs --copy-native` only after deliberate source/asset changes. The matching `--check --copy-native` mode verifies generated files and packaged bytes without rewriting them. Default generation and validation require the full 20-model catalogue; `--allow-partial` and `--models` are authoring-only options and do not establish complete catalogue acceptance.

The dedicated `Vehicle reference models` CI job checks actual geometry, all panel surface probes, budgets, immutable accepted asset hashes, native byte parity, generated output and server/client classification coverage. None of those checks substitutes for actual browser appearance or integrated listing workflows. The progress register records the separate completed visual and application gates.

## Website seller integration checkpoint

The seller wizard now chooses schema 2 only for a fresh draft using the server capability response. Restored unversioned drafts stay legacy. Create responses explicitly identify reused drafts; a fresh form cannot overwrite an existing report merely because its model matches. HPI-created drafts carry the selected vehicle classification and intent from their first save.

The editor preserves original IDs, photographs, coordinate extensions, type strings and source snapshots. Unchanged edit/save operations retain historical whitespace. Deliberate location changes become manual areas instead of retaining a stale exact point. Invalid or unsupported evidence stays visible and read-only; it cannot become a clean report or a replacement empty save.

Browser drafts and checkout bindings are isolated by owner and the effective personal/business workspace. Earlier user-only browser copies remain intact and are not silently assigned to a business. Canonical server restoration checks vehicle identity as well as schema/model. An unidentified caravan needs a listing ID saved in the same snapshot. Account/workspace changes during an awaited operation invalidate that operation's response. Completed submissions clear their draft reference and cannot autosave the finished form again.

An edit's HPI checkout uses a separate tab-local owner/workspace-bound snapshot. The return verifies payment metadata, canonical listing identity, and the report binding before restoring edit mode, unsaved evidence and auction schedule. A new listing's browser draft is not overwritten by the edit. Unloaded reports and unfinished entries block checkout and publication.

Block 5 validation on 2 January 2027: full web TypeScript passed; 25 tests executed the actual Wizard handlers/effects, 67 evidence/identity/workspace/viewer tests passed independently, and 83 existing seller-form regressions passed. Batches overlap. Backend listing-service tests and TypeScript also passed after adding explicit create/reuse response identity and the conversion classification guard. The existing Web Listing CI damage step includes the new focused tests.

The same existing laptop Chrome tab passed 34 actual-component interaction checks: real surface selection, photo-input/compression with clearly labelled local storage fixtures, edit/save/reload/full refresh, complete empty envelopes, all 20 model loads, campervan/motorhome panels, custom interior evidence, unsupported/manual states and 375px layout with 44px view controls. Three additional checks loaded the original saloon, hatchback and SUV assets. Legacy record no-op saving preserved all original evidence. These checks use the loopback-only `scripts/3d/seller-preview*` harness; they do not claim authentication, production photo storage, payment or final real-account uploads.

## Native integration and server compatibility checkpoint

The native seller and buyer use the same lossless evidence, immutable model registry and marker rules as the website. The original native HTML, Three169 bundle, decoder and three legacy assets retain their accepted hashes. Schema 2 uses a separate HTML viewer with selected local GLB loading, bounded caching, 64KB ordered transfer, session/revision validation, semantic mesh hits, projected framing and triangle occlusion. Its rich surface callback is separate from the legacy point-only callback.

Seller forms are keyed by authenticated owner, workspace generation and route. Restored drafts retain their version. Fresh capability failures block creation rather than guessing legacy. The full form, photographs, original evidence and bound listing ID are saved together before checkout. Edit HPI state has a separate owner/workspace/listing key, cannot overwrite an unrelated fresh draft, is verified against canonical vehicle/report identity on resume, and is removed only after the listing and condition saves succeed. Failed publication retains the draft. An explicit reused or uncertain create response requires review and never authorizes replacing inherited evidence. Conversion preserves the source classification and report and returns the seller to review.

Native buyer screens require a canonical full listing/auction before mounting the viewer even when navigation supplied a preloaded card. Report retries may retain verified same-owner evidence while withholding a clean/grade claim until successful. Purchase evidence uses its own snapshot and labels current-listing fallback honestly. Unknown or malformed records retain readable descriptions and photographs without invented pins, editing or an undamaged grade.

Block 7 validation includes 177 focused client tests across the exact native CI command: contract, actual Three169 decoding of all 20 assets, viewer bridge, actual editor, evidence, full-form Zustand storage, actual seller handlers and native buyer lifecycle. Full native TypeScript passed. Independent server compatibility validation passed 400 tests across 15 suites and a separate 12-case actual PostgreSQL query rehearsal. The PostgreSQL rehearsal kept obligation rows and applied discovery predicates before page limits/counts; it cleaned its synthetic rows and stopped the temporary process. Test batches overlap and are not cumulative unique counts.

Actual laptop review used the same existing Chrome target and passed 43 checks with all 20 models, 24 screenshots, 320×280 and 320×500 views, semantic exact taps, empty/read-only/drag rejection, 44px marker targets, selection, incomplete transfers, context loss/reload and stale bridge rejection. No new browser, context or tab was opened. The source for the isolated native-runtime harness and its protocol/operator guide is `scripts/3d/native-viewer-preview*`. Chrome runtime evidence does not substitute for a physical Android/iOS WebView or signed-build delivery.

The server now filters incompatible discovery before pagination, rejects incompatible full details after authorization, protects create/reuse/copy/convert before writes, and omits an incompatible purchase snapshot as a whole. Existing financial/handover obligations remain available. These measures do not repair an already-installed old renderer with preloaded data; the activation gate below remains separate.

## Confirmed older-client paths that must be handled before activation

The initial data foundation protects evidence from incompatible writes. It does not make old applications render new geometry. The completed viewer and server compatibility work must be reviewed together.

### Preloaded retail cards

The inspected native `VehicleDetailScreen` renders `route.params.listing` even when its subsequent facts fetch fails. Home, search, comparison, body-style guide, seller profile and seller dashboard screens can navigate with an already loaded card. Rejecting only `/damage/:id` or the listing-detail response does not prevent this old client from drawing its generic model.

Card sources requiring compatibility treatment include `/listings`, `/listings/featured`, `/listings/my`, `/sellers/:userId/listings`, `/auctions/active`, `/auctions/scheduled` and watchlist endpoints. Filter incompatible discovery rows before pagination and totals. Preserve null/1 legacy behavior. Enable these guards before any v2 listing can be returned and retained in old navigation, comparison or watchlist state.

### Authoritative detail and create/copy responses

Guard incompatible full listing and auction detail reads after normal access checks. Auction initial loading waits for authoritative detail; retail deep links and offer/history vehicle navigation also fetch detail. An old application's generic error text may not display the server's update instruction.

Creation/import may reuse an existing draft. Conversion lookup, also-retail, also-auction and conversion responses must not expose an inherited v2 row as legacy to an incompatible caller. Preserve the source binding and evidence.

### Purchase evidence and ongoing obligations

Native `DealerPurchaseDetailScreen` can open its viewer directly from `listingRecord.damage` returned by `/dealers/purchases/:id`. It does not require a separate damage read. For an incompatible reader, withhold the entire optional `listingRecord`, retaining financial and handover fields, or return an appropriate full-response compatibility error. Removing only `damage` can crash that old screen; replacing it with an empty array falsely describes an undamaged listing.

Preserve access to bids, offers, auction wins, delivery, communication, receipts and accounting obligations. Discovery filtering must not silently remove these records. Their vehicle navigation should use the guarded authoritative route, and their compatible readers should retain full evidence.

### Notifications and caching

The inspected auction websocket events carry auction IDs, prices and status, not complete vehicle cards. Generic notification `screen`/`params` routing can accept a preloaded retail listing, however. Do not inject an incompatible complete v2 card through that bypass.

Every capability-dependent response must merge the capability header into `Vary` without dropping existing values such as `Origin`. Authenticated snapshots and histories require private/no-store handling. Current reader header propagation must cover every route family whose nested vehicle response is gated.

## Activation and delivery

Both `DAMAGE_MODEL_V2_ENABLED=true` and a valid non-future UTC `DAMAGE_MODEL_V2_ACTIVATED_AT` are required. Deployment alone must not activate the feature. Disabling fresh creation later must not downgrade rows already using schema 2.

Do not distribute the intermediate data-foundation build as a complete capable reader: it already advertises schema 2 but its screen integration is unfinished. Activation follows integrated website/native viewers, old-client path checks, assets and applicable release evidence.

The existing optional Play Store update prompt is not a mandatory minimum-version gate. Android OTA is disabled by the project's Play Store update policy. iOS runtime/update behavior does not establish that every installed binary has received this feature. Use the existing reviewed candidate and release workflows; do not repurpose a historical change-specific approval.

Final owner-requested evidence consists of actual auction and retail upload interactions in the same existing browser, with the designated test account and a suitable authorised test vehicle. Credentials never belong in source, reports, scheduled prompts or evidence files. A draft-only test or unavailable signed-device test must be identified accurately, rather than counted as an unperformed publication or delivery.
