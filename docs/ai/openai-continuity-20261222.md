# OpenAI helper-path continuity — 22 December 2026

Status: implementation candidate only. No paid generation, production configuration, deployment or model traffic.

## Scope

This work covers three helper paths only:

- fixed guided-tour narration
- structured vehicle search recommendations
- vehicle listing-description generation

The main MaziuM chat remains separately configured through `OPENAI_MAZIUM_CHAT_MODEL`.

## Versioned narration assets

The authenticated narration endpoint now checks an optional private asset directory before calling the speech provider.

- `TOUR_NARRATION_ASSET_DIR` is the private root directory.
- `TOUR_NARRATION_ASSET_REVISION` selects one immutable catalog version.
- Each file is named `<catalog-sha256>.mp3` beneath that revision.
- Only keys already present in `TOUR_NARRATION` can be requested.
- Existing authentication, per-user rate limiting, private response caching, size limits and visible client text fallback stay in force.
- A missing asset falls back to the existing provider path during migration.
- A corrupt or oversized asset fails closed and does not expose filesystem or provider details.

Before enabling an asset revision, verify that all 60 catalog keys have exactly one reviewed MP3, record hashes and source revision, and test fresh-instance authenticated web, signed iOS and signed Android playback. Asset generation is a separately authorised paid operation.

## Retiring text helper models

Structured search now uses `OPENAI_SEARCH_RECOMMENDATION_MODEL`, defaulting to `gpt-6-luna`.

Listing-description generation now uses `OPENAI_LISTING_DESCRIPTION_MODEL`, defaulting to `gpt-6-luna`.

Do not deploy these defaults until the paid-evaluation gate and independent release review pass. Search verification must assert normalized filter-card labels and parameters. Listing verification must assert supplied-fact accuracy, no invented warranty/finance/dealer claims, contact sanitization and safe fallback behavior. A successful main-chat check does not certify either helper.

## Accountable owners and deadlines

- Backend/AI engineering owner: implementation and evaluation evidence by 24 December 2026.
- Mobile QA owner: fresh-cache signed playback and visible fallback by 30 December 2026.
- Release owner: narration continuity release no later than 5 January 2027.
- Release owner: structured search and listing-copy migration no later than 13 January 2027.

## Release and rollback

Release remains blocked by the existing paid-model evaluation, production-image, signed-client playback and live-smoke gates. Keep live payments and unrelated settings unchanged.

Rollback by reverting the continuity commit, restoring the previous helper-model environment values and selecting the previous complete asset revision. Preserve the authenticated endpoint, catalog allowlist and visible text fallback throughout rollback.
