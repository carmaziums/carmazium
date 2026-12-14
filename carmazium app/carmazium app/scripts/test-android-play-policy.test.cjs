const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { enforceAndroidPlayStoreUpdates } = require('../plugins/withAndroidPlayStoreUpdates');
const { assertAndroidPlayUpdatePolicy, parseAaptManifest } = require('./verify-android-play-updates.cjs');
const appRoot = path.resolve(__dirname, '..');
const permission = 'android.permission.REQUEST_INSTALL_PACKAGES';
const prefix = 'expo.modules.updates.';
const item = (name, value) => ({ $: { 'android:name': name, 'android:value': value } });
const unsafe = () => ({
  manifest: { $: { package: 'uk.carmazium.app' },
    'uses-permission': [{ $: { 'android:name': permission } }, { $: { 'android:name': 'android.permission.INTERNET' } }],
    'uses-permission-sdk-23': [{ $: { 'android:name': permission } }],
    application: [{ $: { 'android:name': '.MainApplication' }, 'meta-data': [
      item(prefix + 'ENABLED', 'true'), item(prefix + 'ENABLED', 'true'),
      item(prefix + 'UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY', '{"expo-channel-name":"production"}'),
      item(prefix + 'EXPO_UPDATE_URL', 'https://u.expo.dev/project'),
      item('unrelated.setting', 'keep'),
    ] }],
  },
});

test('Android policy removes installer variants and cached OTA eligibility, preserving unrelated metadata', () => {
  const manifest = enforceAndroidPlayStoreUpdates(unsafe());
  assertAndroidPlayUpdatePolicy(manifest);
  assert.ok(manifest.manifest['uses-permission'].some(p => p.$['android:name'] === 'android.permission.INTERNET'));
  const metadata = manifest.manifest.application[0]['meta-data'];
  assert.equal(metadata.find(p => p.$['android:name'] === 'unrelated.setting').$['android:value'], 'keep');
  assert.equal(metadata.find(p => p.$['android:name'] === prefix + 'EXPO_UPDATE_URL').$['android:value'], 'https://u.expo.dev/project');
  assert.deepEqual(enforceAndroidPlayStoreUpdates(structuredClone(manifest)), manifest);
});

test('manifest verifier rejects OTA enablement, ambiguous policy, channels and any merged installer permission', () => {
  const baseline = enforceAndroidPlayStoreUpdates(unsafe());
  for (const mutate of [
    m => { m.manifest.application[0]['meta-data'].find(p => p.$['android:name'] === prefix + 'ENABLED').$['android:value'] = 'true'; },
    m => { m.manifest.application[0]['meta-data'].push(item(prefix + 'ENABLED', 'false')); },
    m => { m.manifest.application[0]['meta-data'] = []; },
    m => { m.manifest.application[0]['meta-data'].push(item(prefix + 'UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY', '{}')); },
    m => { m.manifest['uses-permission'].push({ $: { 'android:name': permission } }); },
    m => { m.manifest['uses-permission-sdk-23'].push({ $: { 'android:name': permission } }); },
  ]) {
    const changed = structuredClone(baseline);
    mutate(changed);
    assert.throws(() => assertAndroidPlayUpdatePolicy(changed));
  }
  assert.throws(() => assertAndroidPlayUpdatePolicy(baseline, { merged: true }));
  for (const key of ['uses-permission', 'uses-permission-sdk-23']) {
    baseline.manifest[key] = baseline.manifest[key].filter(p => p.$['android:name'] !== permission);
  }
  assertAndroidPlayUpdatePolicy(baseline, { merged: true });
});

test('final compiled APK parser accepts literal false and rejects true, missing and shadowed policy', () => {
  const tree = [
    'N: android=http://schemas.android.com/apk/res/android',
    '  E: manifest (line=1)',
    '    A: package="uk.carmazium.app" (Raw: "uk.carmazium.app")',
    '    E: application (line=2)',
    '      E: meta-data (line=3)',
    '        A: android:name(0x01010003)="expo.modules.updates.ENABLED" (Raw: "expo.modules.updates.ENABLED")',
    '        A: android:value(0x01010024)=(type 0x12)0x0',
    '      E: meta-data (line=4)',
    '        A: android:name(0x01010003)="expo.modules.updates.EXPO_UPDATES_CHECK_ON_LAUNCH"',
    '        A: android:value(0x01010024)="NEVER"',
    '      E: meta-data (line=5)',
    '        A: android:name(0x01010003)="expo.modules.updates.EXPO_UPDATES_LAUNCH_WAIT_MS"',
    '        A: android:value(0x01010024)=(type 0x10)0x0',
  ].join('\n');
  assertAndroidPlayUpdatePolicy(parseAaptManifest(tree), { merged: true });
  assert.throws(() => assertAndroidPlayUpdatePolicy(parseAaptManifest(tree.replace('(type 0x12)0x0', '(type 0x12)0xffffffff')), { merged: true }));
  assert.throws(() => assertAndroidPlayUpdatePolicy(parseAaptManifest(tree.replace('expo.modules.updates.ENABLED', 'other.setting')), { merged: true }));
  assert.throws(() => parseAaptManifest('invalid'));
});

test('actual Expo introspection disables Android OTA for local/EAS builds while preserving iOS', () => {
  const original = JSON.parse(readFileSync(path.join(appRoot, 'app.json'), 'utf8')).expo;
  assert.equal(original.plugins[0], './plugins/withAndroidPlayStoreUpdates');
  assert.equal(original.updates.enabled, true);
  const raw = execFileSync(process.execPath, [path.join(appRoot, 'node_modules/expo/bin/cli'), 'config', '--type', 'introspect', '--json'],
    { cwd: appRoot, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
      env: { ...process.env, EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1' } });
  const config = JSON.parse(raw);
  assertAndroidPlayUpdatePolicy(config._internal.modResults.android.manifest);
  assert.deepEqual(config.updates, original.updates);
  assert.equal(config._internal.modResults.ios.expoPlist.EXUpdatesEnabled, true);
  assert.equal(config._internal.modResults.ios.expoPlist.EXUpdatesURL, original.updates.url);
  assert.equal(config._internal.modResults.ios.expoPlist.EXUpdatesRuntimeVersion, original.version);
  assert.deepEqual(config.ios.bundleIdentifier, original.ios.bundleIdentifier);
});
