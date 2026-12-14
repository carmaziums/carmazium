// Validate the actual generated or compiled Android manifest, not app.json.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { AndroidConfig } = require('@expo/config-plugins');
const INSTALL_PERMISSION = 'android.permission.REQUEST_INSTALL_PACKAGES';
const PREFIX = 'expo.modules.updates.';

function assertAndroidPlayUpdatePolicy(document, { merged = false } = {}) {
  const manifest = document?.manifest;
  assert.ok(manifest, 'Android manifest is missing');
  assert.equal(manifest.application?.length, 1, 'Exactly one Android application is required');
  for (const [kind, permissions] of Object.entries(manifest)) {
    if (!kind.startsWith('uses-permission')) continue;
    for (const permission of permissions) {
      if (permission.$?.['android:name'] === INSTALL_PERMISSION) {
        assert.ok(!merged && permission.$?.['tools:node'] === 'remove',
          'Android must not request package-install permission');
      }
    }
  }
  const metadata = manifest.application[0]['meta-data'] ?? [];
  for (const [name, value] of Object.entries({
    [PREFIX + 'ENABLED']: 'false',
    [PREFIX + 'EXPO_UPDATES_CHECK_ON_LAUNCH']: 'NEVER',
    [PREFIX + 'EXPO_UPDATES_LAUNCH_WAIT_MS']: '0',
  })) {
    const matches = metadata.filter(item => item.$?.['android:name'] === name);
    assert.equal(matches.length, 1, 'Missing or duplicate Android update metadata: ' + name);
    assert.equal(matches[0].$['android:value'], value, 'Unsafe Android update metadata: ' + name);
    assert.equal(matches[0].$['android:resource'], undefined, 'Update policy must use explicit values');
  }
  assert.ok(!metadata.some(item => item.$?.['android:name'] === PREFIX + 'UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY'),
    'Android must not retain an Expo OTA request channel');
  return { nativeOtaEnabled: false, packageInstallPermission: false, updateDestination: 'Google Play' };
}

// aapt reports binary XML as an indented element/attribute tree. Convert its
// structural output so the identical policy assertions apply to final APKs.
function parseAaptManifest(output) {
  const document = {};
  const stack = [{ indent: -1, node: document }];
  for (const line of output.split(/\r?\n/)) {
    const element = line.match(/^(\s*)E: ([\w.-]+)(?:\s|$)/);
    if (element) {
      const indent = element[1].length;
      while (stack.at(-1).indent >= indent) stack.pop();
      const parent = stack.at(-1).node;
      const node = {};
      (parent[element[2]] ??= []).push(node);
      stack.push({ indent, node });
      continue;
    }
    const attribute = line.match(/^\s*A: ([\w:-]+)(?:\(0x[0-9a-f]+\))?=(.*)$/i);
    if (!attribute) continue;
    const raw = attribute[2];
    let value = raw;
    const quoted = raw.match(/^("(?:\\.|[^"\\])*")/);
    if (quoted) value = JSON.parse(quoted[1]);
    else if (/^\(type 0x12\)0x0$/i.test(raw)) value = 'false';
    else if (/^\(type 0x12\)0xffffffff$/i.test(raw)) value = 'true';
    else {
      const integer = raw.match(/^\(type 0x10\)0x([0-9a-f]+)$/i);
      if (integer) value = String(parseInt(integer[1], 16));
    }
    (stack.at(-1).node.$ ??= {})[attribute[1]] = value;
  }
  assert.equal(document.manifest?.length, 1, 'aapt did not return one manifest');
  return { manifest: document.manifest[0] };
}

async function main(args) {
  let manifest, merged = false;
  if (args[0] === '--xml' && args.length === 2) {
    manifest = await AndroidConfig.Manifest.readAndroidManifestAsync(args[1]);
  } else if (args[0] === '--apk' && args.length === 3) {
    manifest = parseAaptManifest(execFileSync(args[1], ['dump', 'xmltree', args[2], 'AndroidManifest.xml'],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
    merged = true;
  } else {
    throw new Error('Usage: verify-android-play-updates.cjs --xml manifest.xml | --apk aapt apk');
  }
  console.log(JSON.stringify(assertAndroidPlayUpdatePolicy(manifest, { merged })));
}
module.exports = { assertAndroidPlayUpdatePolicy, parseAaptManifest };
if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
