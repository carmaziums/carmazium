const { AndroidConfig, withAndroidManifest } = require('@expo/config-plugins');

const INSTALL_PERMISSION = 'android.permission.REQUEST_INSTALL_PACKAGES';
const UPDATE_PREFIX = 'expo.modules.updates.';
const FINAL_METADATA = {
  [UPDATE_PREFIX + 'ENABLED']: 'false',
  [UPDATE_PREFIX + 'EXPO_UPDATES_CHECK_ON_LAUNCH']: 'NEVER',
  [UPDATE_PREFIX + 'EXPO_UPDATES_LAUNCH_WAIT_MS']: '0',
};
const REQUEST_HEADERS = UPDATE_PREFIX + 'UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY';

// Register FIRST: Android manifest mods run in reverse plugin order. This
// finalizes Expo's metadata without changing the shared/iOS updates config.
function enforceAndroidPlayStoreUpdates(androidManifest) {
  const manifest = androidManifest.manifest;
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  const replaced = new Set([...Object.keys(FINAL_METADATA), REQUEST_HEADERS]);
  application['meta-data'] = (application['meta-data'] ?? [])
    .filter(item => !replaced.has(item.$?.['android:name']));
  for (const [name, value] of Object.entries(FINAL_METADATA)) {
    application['meta-data'].push({ $: { 'android:name': name, 'android:value': value } });
  }
  manifest.$ = { ...manifest.$, 'xmlns:tools': 'http://schemas.android.com/tools' };
  // Removal markers prevent dependencies from adding the installer permission
  // back during Gradle's manifest merge, including its API-23 spelling.
  for (const key of ['uses-permission', 'uses-permission-sdk-23']) {
    manifest[key] = (manifest[key] ?? []).filter(item => item.$?.['android:name'] !== INSTALL_PERMISSION);
    manifest[key].push({ $: { 'android:name': INSTALL_PERMISSION, 'tools:node': 'remove' } });
  }
  return androidManifest;
}

module.exports = config => withAndroidManifest(config, result => {
  result.modResults = enforceAndroidPlayStoreUpdates(result.modResults);
  return result;
});
module.exports.enforceAndroidPlayStoreUpdates = enforceAndroidPlayStoreUpdates;
