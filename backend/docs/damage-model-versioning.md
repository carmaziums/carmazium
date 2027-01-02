# Original damage models: backend contract

The expanded model system applies only to explicitly fresh compatible drafts created after server activation. This code does not activate it. Existing listings, pre-release local drafts and all inherited evidence retain their original format.

## Persisted identity

`Listing.damageSchemaVersion` is nullable: missing, `null` and `1` mean legacy; `2` means the original expanded catalogue. Other values are unsupported, not legacy.

`Listing.damageModelId` is a nullable immutable asset key, such as `motorcycle-v1`. The suffix identifies the immutable original asset revision. A schema-2 row with a null model uses manual/photo reporting because its classification has no known model. It cannot accept exact 3D coordinates.

Ordinary edits, publishing, reactivation, auction rescheduling and administrative relisting never reassign these fields. Both Auction-to-Retail and Retail-to-Auction copies inherit them, even when no damage is reported. They copy the original evidence coordinates and photos with new record IDs because IDs belong to one listing.

Seller and admin corrections to a legacy body must retain its original viewer family. An omitted legacy body on conversion inherits the source value. Clearing an existing body or changing its viewer family is refused before a write. Linked damage saves also check that both legacy viewers agree before replacing evidence. On schema 2, a correction that resolves to a different model fails before other fields are written. Alias changes resolving to the same asset, such as SUV to CROSSOVER, are allowed. A model-changing correction requires review or a genuinely fresh listing with newly entered evidence; there is no coordinate remapping or reset endpoint in this change.

## Fresh draft creation and activation

Normal creation and URL import accept optional `damageModelIntent: "V2_FRESH" | "LEGACY"`. This is a create-only origin intent, not a writable schema version. Missing intent and `LEGACY` always create legacy provenance. Existing/idempotently reused drafts are returned unchanged regardless of intent.

`V2_FRESH` receives schema 2 only when both server settings permit it:

- `DAMAGE_MODEL_V2_ENABLED=true`
- `DAMAGE_MODEL_V2_ACTIVATED_AT` is a valid fixed ISO UTC timestamp at or before server time.

The flag defaults off, and a missing/invalid/future timestamp fails closed to legacy. The server chooses the exact model from its catalogue. Disabling activation later does not downgrade existing schema-2 listings.

`GET /damage/capabilities` is public and read-only, with `Cache-Control: no-store`:

```json
{
  "success": true,
  "data": {
    "activeSchemaVersion": 1,
    "supportedSchemaVersions": [1, 2],
    "models": [
      { "id": "motorcycle-v1", "vehicleType": "MOTORCYCLE", "bodyTypes": [] }
    ]
  }
}
```

The response contains the full catalogue; the example shows one entry. Motorcycles select by vehicle type. A compatible client can mark only a genuinely new Start Fresh draft as `V2_FRESH` after reading active schema 2. Restoring saved/local content without explicit provenance stays `LEGACY`; a device timestamp must not promote it.

## Damage writes

Legacy requests keep the existing `{ detections: [...] }` contract. A schema-2 replacement requires this complete envelope, including an empty replacement:

```json
{
  "detections": [],
  "schemaVersion": 2,
  "modelId": "motorcycle-v1"
}
```

For manual-only schema-2 listings, the envelope explicitly carries `modelId: null`. Exact points must retain `coords.referenceModelId` matching the listing and `coords.referenceSchemaVersion: 2`, alongside the existing normalized `surfacePoint`. Missing or mismatched provenance is rejected before damage rows are deleted. V2 points cannot be submitted to a legacy listing.

The service checks a genuine reciprocal Auction/Retail sibling's provenance before replacing either side. A mixed-version or mismatched-model pair fails atomically, including empty writes. The existing ownership, active dealer-staff, photo-ownership, record-ID and coordinate validation remains in force.

## Reads and snapshots

Compatible condition readers send `X-CarMazium-Damage-Schema: 2`.

Dedicated `GET /damage/:listingId` and `GET /auctions/:id/damage` reject unsupported v2/unknown formats with HTTP 409 and `code: DAMAGE_CLIENT_UPGRADE_REQUIRED`. Legacy access rules and response data remain unchanged. Successful responses retain `data` as a record array and add top-level `damageSchemaVersion` and `damageModelId`, even for zero records.

Full listing and auction details reject incompatible readers with HTTP 409 after existing authorization and before view-count or backfill writes. The guard applies to the complete condition-bearing response; deleting only `damageRecords` would let an older app invent an empty report from its preloaded card.

Discovery queries apply the shared compatibility predicate in PostgreSQL before page limits, counts, featured limits and facets. This includes public, own and seller listings, active/scheduled auctions, watchlist and shortlist. Legacy null/1 rows remain available. A schema-2 manual-only row is readable by a schema-2 client; unknown schemas and model IDs remain unsupported.

Create/reuse, import, conversion and linked-copy responses check the caller capability before their writes. A support header alone never grants fresh creation. Purchase endpoints withhold an incompatible optional `listingRecord` in full, using its own saved snapshot binding, while retaining payment, fees and handover details. Obligation collections are not silently filtered; incompatible sale/status action responses use a summary acknowledgement rather than a full advert.

Capability-dependent routes merge `X-CarMazium-Damage-Schema` into `Vary`, preserving `Origin`. Authenticated and mutation responses are `private, no-store`.

New purchase evidence snapshots include the persisted schema, model and vehicle type; existing historical snapshot JSON is not modified.

**Read guards alone cannot stop an already-installed app from displaying its own default sedan model.** Activation must remain off until compatible web/iOS/Android readers and draft creation flows are verified and the rollout decision addresses older installed clients. Blocking incompatible mutations protects evidence; it does not establish visual compatibility for old applications.

## Migration and verification

The additive migration adds nullable columns without a v2 default and adds the motorised `MOTORHOME` classification. It contains no data UPDATE or coordinate conversion. Apply the schema migration before deploying code that selects these columns. This change must never be enabled by the migration alone.

Focused Jest suites exercise actual create/retry/copy/update/read/save service calls. The guarded `DAMAGE_POSTGRES_TEST=1` suite uses only the exact disposable loopback database and verifies that incompatible paired writes preserve IDs, coordinates and photographs. Release verification also compares a legacy fixture before and after the additive migration and confirms that it retains null provenance and unchanged damage evidence.
