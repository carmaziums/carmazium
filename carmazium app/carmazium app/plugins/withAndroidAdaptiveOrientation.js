const { AndroidConfig, withAndroidManifest } = require('@expo/config-plugins');

function allowAndroidActivityRotation(androidManifest) {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(androidManifest);
  activity.$['android:screenOrientation'] = 'unspecified';
  return androidManifest;
}

// Override the shared portrait setting only for Android's main activity.
// iOS continues to use app.json's portrait orientation.
module.exports = config => withAndroidManifest(config, result => {
  result.modResults = allowAndroidActivityRotation(result.modResults);
  return result;
});
module.exports.allowAndroidActivityRotation = allowAndroidActivityRotation;
