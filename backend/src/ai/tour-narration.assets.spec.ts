import { readFileSync } from 'fs';
import path from 'path';
import { TOUR_NARRATION } from './tour-narration.catalog';
import { validateTourNarrationAssetManifest } from './tour-narration.assets';

const keys = Object.keys(TOUR_NARRATION);
const entry = (key: string) => ({
  key,
  filename: `${key}.mp3`,
  sha256: 'a'.repeat(64),
  contentType: 'audio/mpeg',
  bytes: 1_000,
});
const manifest = () => ({
  schemaVersion: 1,
  revision: 'catalog-v1',
  assets: keys.map(entry),
});

describe('Tour narration asset release manifest', () => {
  it('covers every one of the 60 approved scripts exactly once', () => {
    expect(keys).toHaveLength(60);
    expect(() => validateTourNarrationAssetManifest(manifest())).not.toThrow();
  });

  it('rejects missing, duplicate and unapproved script hashes', () => {
    const missing = manifest();
    missing.assets.pop();
    expect(() => validateTourNarrationAssetManifest(missing)).toThrow(
      'incomplete',
    );

    const duplicate = manifest();
    duplicate.assets[1] = { ...duplicate.assets[0] };
    expect(() => validateTourNarrationAssetManifest(duplicate)).toThrow(
      'duplicate',
    );

    const unapproved = manifest();
    unapproved.assets[0] = entry('0'.repeat(64));
    expect(() => validateTourNarrationAssetManifest(unapproved)).toThrow(
      'unapproved',
    );
  });

  it.each([
    ['wrong filename', { filename: 'wrong.mp3' }, 'filename'],
    ['wrong checksum', { sha256: 'not-a-sha256' }, 'checksum'],
    ['wrong content type', { contentType: 'text/html' }, 'content type'],
    ['undersized audio', { bytes: 99 }, 'size'],
    ['oversized audio', { bytes: 2_000_001 }, 'size'],
  ])('rejects %s', (_name, change, expected) => {
    const value = manifest();
    value.assets[0] = { ...value.assets[0], ...change };
    expect(() => validateTourNarrationAssetManifest(value)).toThrow(expected);
  });

  it('keeps visible tour text as the fresh-cache fallback when audio is unavailable', () => {
    const source = readFileSync(
      path.resolve(process.cwd(), '../src/components/onboarding/TourVoice.tsx'),
      'utf8',
    );
    expect(source).toContain('You can still follow the text.');
    expect(source).toContain('status === "error"');
    expect(source).toContain('Try voice again');
  });
});
