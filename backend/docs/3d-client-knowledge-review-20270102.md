# Expanded vehicle clients: support knowledge review

Reviewed on 2 January 2027 after merging the server preparation into the
completed website/native feature. This document records source behavior,
not production activation or signed-app delivery.

## Existing knowledge sources changed by the clients

| Source | Reviewed behavior and guidance |
| --- | --- |
| Native `components/damage/ThreeDVehicleViewer.tsx` | Missing/null/1 keeps the original viewer. Supported schema-2 bindings select the separate original-geometry viewer. Unsupported or manual-only bindings do not substitute a legacy car. Delivery remains conditional on an updated installed client. |
| Native `lib/damageMarkers.ts` | Schema-2 exact points require matching saved model identity/revision. Legacy family approximation remains separate; grouping cannot reinterpret coordinates. |
| Native `lib/nativeDamageRecords.ts` | Re-exports the reviewed `nativeDamageEvidence.ts` implementation, which preserves saved provenance and identifiers. Both wrapper and implementation are fingerprinted; new metadata does not imply upgrading inherited evidence. |
| `src/app/auctions/live/[id]/page.tsx` | Authoritative auction/report reads use compatible-reader metadata. Current seller evidence remains distinct from independent inspection and purchase snapshots. Read failures cannot become clean reports. Existing fees, reserves, bidding, handover and access rules remain unchanged. |
| `src/components/listing/ListingWizard.tsx` | Fresh forms wait for server capability and keep their initial origin; resumed/reused drafts retain their saved binding. The leisure selector explicitly distinguishes caravan, campervan and motorhome. Account/workspace changes invalidate requests, and checkout restoration retains the exact existing draft. Photo requirements, prices, payment and review obligations are unchanged. |
| `src/lib/auctionApi.ts` | Compatible-reader request metadata is forwarded with auction damage access. It does not grant authorization, change auction financial terms or imply a new reader has shipped. |

Native paths above are relative to
`carmazium app/carmazium app/src/`. These six previous fingerprints are
refreshed after source review. No previous fingerprint source is removed.

## Additional explicit evidence sources

- `src/lib/importDamageDraft.ts`: URL/CSV imports retain their first successful
  origin, require a matching confirmed classification for new format, preserve
  reused drafts, and direct touring caravans to the single-listing form. The
  single form does not require a VIN/CRiS number; the import guidance must not
  be read as creating a new identity requirement. CAR/HGV require a valid
  body shape; MOTORCYCLE requires an empty body_type and selects its reference
  automatically. Import dialogs use Retry shape check, while Retry condition
  form belongs to the website's new-listing wizard.
- Native `lib/nativeDamageEvidence.ts`: the implementation behind the retained
  record wrapper preserves original IDs, coordinates, photo references and
  unsupported raw evidence rather than replacing it with an empty report.
- `src/components/listing/VehicleDamageMapper.tsx` and the native
  `components/damage/SellerDamageEditor.tsx`: individual evidence remains
  editable, a 101st new report entry is blocked, and manual locations do not
  invent an exact point. Failed photo upload is not successful persistence.
- Website and native `components/.../ReferenceVehicleViewer.tsx`: true saved
  surface points and bounded groups expose each separate record without moving
  stored coordinates; buyer controls do not create seller damage.
- `src/lib/buyerDamagePresentation.ts` and native
  `components/damage/BuyerDamageViewer.tsx`: failed, unsupported and malformed
  evidence remains distinguishable from an explicitly empty successful report.
- `src/lib/damageModelRegistry.ts`: the prepared catalogue follows saved
  immutable model identity, supports 20 original body families and distinct
  motorised/towable leisure geometry, and offers honest manual areas.
- Native `screens/sell/SellCarFlowScreen.tsx`: the complete seller form
  implements the compatible draft/checkout contract; its leisure labels now
  match the website. The label correction changes no selection handler.

## Support guidance and release limits

Knowledge states that the 20-model catalogue is prepared and remains subject
to separate server activation, exact saved provenance and delivery of a
compatible reader. It does not claim live availability on an account or an
installed app. Older clients may show their earlier leisure labels.

The new guidance explains the new-form retry, import classification, separate
motorcycle/campervan/motorhome geometry, grouped overlapping marks, the
100-entry limit and manual areas. Existing and reused drafts, edits, relists,
channel conversions, copies and purchase evidence retain their original
binding. Failed reports are not clean vehicles or independently inspected
condition claims.

No price, fee, refund, ownership, account access, privacy or publication policy
is changed by this knowledge update. The paid model evaluation, source drift
validator, approval gate and release dependencies remain in force. Focused
retrieval tests cover these client facts alongside the server preparation's
activation and legacy-preservation cases; the exact results are recorded in
the external progress/evidence register.
