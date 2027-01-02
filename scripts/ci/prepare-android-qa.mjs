import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Pure preparation shared with the focused safety regression. The input
 * production manifests are never mutated; only the ephemeral QA copy is. */
export function prepareAndroidQa({ app, eas, mode = 'baseline', eventName, sourceSha, reviewedSha, readOnlyFlag }) {
  if (!['baseline', '3d-reference'].includes(mode)) throw new Error('Unknown Android QA mode.');
  if (readOnlyFlag !== '1') throw new Error('Android QA requires EXPO_PUBLIC_QA_READ_ONLY=1.');
  const fixture = mode === '3d-reference';
  if (fixture && (eventName !== 'workflow_dispatch' || !/^[a-f0-9]{40}$/.test(sourceSha ?? '') || reviewedSha !== sourceSha)) {
    throw new Error('The isolated 3D fixture requires manual dispatch and the exact reviewed source_sha.');
  }
  const result = JSON.parse(JSON.stringify(app));
  const env = { EXPO_PUBLIC_QA_3D_REFERENCE_FIXTURE: fixture ? '1' : '0' };
  const publicKeys = ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY',
    'EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'EXPO_PUBLIC_BUSINESS_DASHBOARD_ENABLED'];
  if (fixture) {
    // Do not inherit preview account/service settings into the isolated fixture.
    // The APK also has no INTERNET permission; this is not a mock live backend.
    for (const key of publicKeys) env[key] = '';
    result.expo.android.blockedPermissions = [...new Set([
      ...(result.expo.android.blockedPermissions ?? []), 'android.permission.INTERNET',
    ])];
  } else {
    const config = { ...(eas.build?.preview?.env ?? {}), EXPO_PUBLIC_BUSINESS_DASHBOARD_ENABLED:
      eas.build?.production?.env?.EXPO_PUBLIC_BUSINESS_DASHBOARD_ENABLED };
    if (config.EXPO_PUBLIC_BUSINESS_DASHBOARD_ENABLED !== 'true') throw new Error('QA must exercise the enabled production business dashboard');
    for (const key of publicKeys) {
      if (typeof config[key] !== 'string' || !config[key] || /[\r\n]/.test(config[key])) throw new Error('Missing or malformed public preview value: ' + key);
      env[key] = config[key];
    }
  }
  // Preserve the existing independent QA installer identity and signing path.
  result.expo.version = '1.0.1';
  result.expo.android.versionCode = 2;
  result.expo.name = 'CarMazium QA';
  result.expo.slug = 'carmazium-qa';
  result.expo.scheme = 'carmazium-qa';
  result.expo.android.package = 'uk.carmazium.qa';
  result.expo.android.intentFilters = [];
  result.expo.updates.enabled = false;
  delete result.expo.updates.url;
  // Existing QA-only workaround; normal app.json and EAS profiles are untouched.
  const buildProps = result.expo.plugins.find(plugin => Array.isArray(plugin) && plugin[0] === 'expo-build-properties');
  if (!buildProps?.[1]?.android) throw new Error('Missing Android build properties');
  buildProps[1].android.enableProguardInReleaseBuilds = false;
  buildProps[1].android.enableShrinkResourcesInReleaseBuilds = false;
  return { app: result, env, metadata: { schemaVersion: 1, mode, sourceSha,
    packageName: 'uk.carmazium.qa', qaReadOnly: true, fixtureFlag: fixture,
    internetPermissionExpected: !fixture, signing: 'ephemeral-debug', runtimeVerified: false } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { app, env, metadata } = prepareAndroidQa({
    app: JSON.parse(fs.readFileSync('app.json', 'utf8')),
    eas: JSON.parse(fs.readFileSync('eas.json', 'utf8')),
    mode: process.env.CARMAZIUM_QA_MODE || 'baseline', eventName: process.env.GITHUB_EVENT_NAME,
    sourceSha: process.env.GITHUB_SHA, reviewedSha: process.env.CARMAZIUM_QA_REVIEWED_SHA,
    readOnlyFlag: process.env.EXPO_PUBLIC_QA_READ_ONLY,
  });
  if (!process.env.GITHUB_ENV || !process.env.RUNNER_TEMP) throw new Error('QA preparation requires its workflow environment.');
  fs.writeFileSync('app.json', JSON.stringify(app, null, 2) + '\n');
  fs.appendFileSync(process.env.GITHUB_ENV, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''));
  fs.writeFileSync(path.join(process.env.RUNNER_TEMP, 'carmazium-qa-build-metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
  console.log(`Prepared ${metadata.mode} QA package; production package, signing and release settings are unchanged.`);
}
