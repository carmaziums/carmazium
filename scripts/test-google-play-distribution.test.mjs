import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareGooglePlayDistribution } from './prepare-google-play-distribution.mjs';
const native = new URL('../carmazium app/carmazium app/', import.meta.url);
test('Android-only staging retains identity and the shared updater, while stripping installer and OTA settings', () => {
  const directory = mkdtempSync(join(tmpdir(), 'carmazium-play-'));
  try {
    mkdirSync(join(directory, 'src/lib'), { recursive: true });
    const original = JSON.parse(readFileSync(new URL('app.json', native), 'utf8'));
    original.expo.android.versionCode = 135;
    original.expo.android.permissions.push('android.permission.REQUEST_INSTALL_PACKAGES');
    original.expo.updates.requestHeaders = { 'expo-channel-name': 'production' };
    writeFileSync(join(directory, 'app.json'), JSON.stringify(original));
    const shared = readFileSync(new URL('src/lib/appUpdater.ts', native), 'utf8');
    writeFileSync(join(directory, 'src/lib/appUpdater.ts'), shared);
    // No distribution variant is needed: prep must never replace shared source.
    prepareGooglePlayDistribution(directory);
    const result = JSON.parse(readFileSync(join(directory, 'app.json'), 'utf8')).expo;
    assert.equal(result.android.package, 'uk.carmazium.app');
    assert.equal(result.android.versionCode, 135);
    assert.equal(result.version, original.expo.version);
    assert.deepEqual(result.ios, original.expo.ios);
    assert.deepEqual(result.extra, original.expo.extra);
    assert.equal(result.updates.enabled, false);
    assert.equal(result.updates.checkAutomatically, 'NEVER');
    assert.equal(result.updates.fallbackToCacheTimeout, 0);
    assert.equal(result.updates.requestHeaders, undefined);
    assert.ok(!result.android.permissions.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
    assert.ok(result.android.blockedPermissions.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
    assert.equal(readFileSync(join(directory, 'src/lib/appUpdater.ts'), 'utf8'), shared);
    assert.equal(existsSync(join(directory, 'src/lib/appUpdater.play.ts')), false);
    prepareGooglePlayDistribution(directory);
    assert.deepEqual(JSON.parse(readFileSync(join(directory, 'app.json'), 'utf8')).expo, result);
    original.expo.android.package = 'example.other';
    writeFileSync(join(directory, 'app.json'), JSON.stringify(original));
    assert.throws(() => prepareGooglePlayDistribution(directory), /identity/);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('both Android candidate workflows enforce store updates before and after native compilation', () => {
  for (const name of ['carmazium-android-play-candidate.yml', 'carmazium-android-release-candidate.yml']) {
    const flow = readFileSync(new URL('../.github/workflows/' + name, import.meta.url), 'utf8');
    assert.ok(flow.indexOf('prepare-google-play-distribution.mjs') < flow.indexOf('npx expo prebuild'));
    assert.match(flow, /verify-android-play-updates\.cjs --xml android\/app\/src\/main\/AndroidManifest\.xml/);
    assert.match(flow, /verify-android-play-updates\.cjs --apk "\$tools\/aapt" "\$apk"/);
    assert.match(flow, /test-app-updater\.test\.mjs scripts\/test-app-update-prompt\.test\.mjs scripts\/test-play-updater\.test\.mjs scripts\/test-android-play-policy\.test\.cjs/);
    assert.doesNotMatch(flow, /app\.expo\.updates\.requestHeaders=/);
  }
  const flow = readFileSync(new URL('../.github/workflows/carmazium-android-play-candidate.yml', import.meta.url), 'utf8');
  assert.match(flow, /dump manifest --bundle=.*play-manifest.xml/);
  assert.match(flow, /verify-android-play-updates\.cjs --xml "\$RUNNER_TEMP\/play-manifest\.xml"/);
  assert.match(flow, /Play AAB contains forbidden self-install permission/);
  assert.match(flow, /Play AAB must keep direct-channel OTA disabled/);
});
test('local releases verify both generated and merged manifests without editing shared configuration', () => {
  const release = readFileSync(new URL('scripts/release-android.mjs', native), 'utf8');
  assert.match(release, /verify-android-play-updates\.cjs/);
  assert.match(release, /merged_manifests/);
  assert.doesNotMatch(release, /prepare-google-play-distribution/);
  const app = JSON.parse(readFileSync(new URL('app.json', native), 'utf8')).expo;
  assert.equal(app.plugins[0], './plugins/withAndroidPlayStoreUpdates');
  assert.equal(app.updates.enabled, true);
});
