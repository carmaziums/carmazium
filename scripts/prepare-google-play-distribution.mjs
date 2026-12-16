import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Android-only CI staging: never replace the shared updater implementation.
// Local/EAS builds use withAndroidPlayStoreUpdates without editing shared
// Expo/iOS settings. Candidate workflows use this in their disposable checkout.
export function prepareGooglePlayDistribution(directory) {
  const path = resolve(directory, 'app.json');
  const app = JSON.parse(readFileSync(path, 'utf8'));
  if (app.expo?.android?.package !== 'uk.carmazium.app') throw new Error('Unexpected Android identity');
  const permission = 'android.permission.REQUEST_INSTALL_PACKAGES';
  app.expo.android.permissions = (app.expo.android.permissions ?? []).filter(value => value !== permission);
  app.expo.android.blockedPermissions = [...new Set([...(app.expo.android.blockedPermissions ?? []), permission])];
  app.expo.updates = { ...app.expo.updates, enabled: false, checkAutomatically: 'NEVER', fallbackToCacheTimeout: 0 };
  delete app.expo.updates.requestHeaders;
  writeFileSync(path, JSON.stringify(app, null, 2) + '\n');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareGooglePlayDistribution(process.argv[2] ?? process.cwd());
}
