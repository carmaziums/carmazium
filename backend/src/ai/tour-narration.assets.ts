import { TOUR_NARRATION } from './tour-narration.catalog';

export interface TourNarrationAssetEntry {
  key: string;
  filename: string;
  sha256: string;
  contentType: string;
  bytes: number;
}

export interface TourNarrationAssetManifest {
  schemaVersion: 1;
  revision: string;
  assets: readonly TourNarrationAssetEntry[];
}

const SHA256 = /^[0-9a-f]{64}$/;
const REVISION = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MIN_MP3_BYTES = 100;
const MAX_MP3_BYTES = 2_000_000;

/**
 * Fail-closed release validation for the fixed, pre-generated tour narration set.
 * This validates metadata only; the release job must independently hash the MP3
 * bytes and compare them with each entry before publishing the revision.
 */
export function validateTourNarrationAssetManifest(
  manifest: unknown,
  catalog: Readonly<Record<string, string>> = TOUR_NARRATION,
): asserts manifest is TourNarrationAssetManifest {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Tour narration asset manifest is missing or invalid');
  }
  const value = manifest as Partial<TourNarrationAssetManifest>;
  if (
    value.schemaVersion !== 1 ||
    typeof value.revision !== 'string' ||
    !REVISION.test(value.revision)
  ) {
    throw new Error(
      'Tour narration asset manifest version or revision is invalid',
    );
  }
  if (!Array.isArray(value.assets)) {
    throw new Error('Tour narration asset manifest entries are missing');
  }

  const expected = new Set(Object.keys(catalog));
  const seen = new Set<string>();
  for (const asset of value.assets) {
    if (!asset || typeof asset !== 'object') {
      throw new Error('Tour narration asset entry is invalid');
    }
    const { key, filename, sha256, contentType, bytes } =
      asset as TourNarrationAssetEntry;
    if (typeof key !== 'string' || !expected.has(key)) {
      throw new Error(
        'Tour narration asset contains an unapproved script hash',
      );
    }
    if (seen.has(key))
      throw new Error('Tour narration asset contains a duplicate script hash');
    seen.add(key);
    if (filename !== `${key}.mp3`)
      throw new Error(
        'Tour narration asset filename does not match its script hash',
      );
    if (contentType !== 'audio/mpeg')
      throw new Error('Tour narration asset content type is invalid');
    if (typeof sha256 !== 'string' || !SHA256.test(sha256)) {
      throw new Error('Tour narration asset checksum is invalid');
    }
    if (
      !Number.isInteger(bytes) ||
      bytes < MIN_MP3_BYTES ||
      bytes > MAX_MP3_BYTES
    ) {
      throw new Error(
        'Tour narration asset size is outside the approved limit',
      );
    }
  }

  const missing = [...expected].filter((key) => !seen.has(key));
  if (missing.length > 0 || seen.size !== expected.size) {
    throw new Error(
      `Tour narration asset manifest is incomplete: ${missing.length} approved scripts missing`,
    );
  }
}
