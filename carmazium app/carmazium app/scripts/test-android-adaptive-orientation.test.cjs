const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { allowAndroidActivityRotation } = require('../plugins/withAndroidAdaptiveOrientation');
const { assertAndroidPlayUpdatePolicy } = require('./verify-android-play-updates.cjs');

const appRoot = path.resolve(__dirname, '..');

test('only the main activity orientation changes and applying the plugin twice is safe', () => {
  const manifest = {
    manifest: {
      application: [{
        $: { 'android:name': '.MainApplication' },
        activity: [
          { $: { 'android:name': '.MainActivity', 'android:screenOrientation': 'portrait',
            'android:windowSoftInputMode': 'adjustResize', 'android:exported': 'true' } },
          { $: { 'android:name': 'com.example.PaymentActivity', 'android:screenOrientation': 'portrait' } },
        ],
      }],
    },
  };
  const expected = structuredClone(manifest);
  expected.manifest.application[0].activity[0].$['android:screenOrientation'] = 'unspecified';
  assert.deepEqual(allowAndroidActivityRotation(manifest), expected);
  assert.deepEqual(allowAndroidActivityRotation(manifest), expected);
});

test('Expo generates unrestricted Android orientation while keeping iOS portrait and Play update policy', () => {
  const original = JSON.parse(readFileSync(path.join(appRoot, 'app.json'), 'utf8')).expo;
  assert.equal(original.orientation, 'portrait');
  assert.equal(original.plugins[0], './plugins/withAndroidPlayStoreUpdates');
  const raw = execFileSync(process.execPath, [path.join(appRoot, 'node_modules/expo/bin/cli'),
    'config', '--type', 'introspect', '--json'], {
    cwd: appRoot,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1' },
  });
  const config = JSON.parse(raw);
  const mods = config._internal.modResults;
  const mainActivity = mods.android.manifest.manifest.application[0].activity
    .find(activity => activity.$['android:name'] === '.MainActivity');
  assert.equal(mainActivity.$['android:screenOrientation'], 'unspecified');
  assert.notEqual(mainActivity.$['android:resizeableActivity'], 'false');
  assert.deepEqual(mods.ios.infoPlist.UISupportedInterfaceOrientations,
    ['UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown']);
  assert.equal(config.ios.supportsTablet, false);
  assert.equal(config.orientation, original.orientation);
  assert.deepEqual(config.updates, original.updates);
  assertAndroidPlayUpdatePolicy(mods.android.manifest);
});
