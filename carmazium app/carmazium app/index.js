// App entry (package.json "main"). Replaces node_modules/expo/AppEntry.js so
// the light/dark palette is resolved BEFORE App — and with it every screen's
// module-level StyleSheet.create() — is evaluated. Nothing imported at the top
// of this file may import a screen or component.
//
// The root component is registered synchronously (React Native expects it to
// exist as soon as the bundle has run); it renders nothing while the native
// splash is still held, then requires App lazily once the theme is applied.
import React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { initThemeFromPreference } from './src/lib/themePreference';
import { Platform, Text, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { nativeDamageQaMode } from './src/lib/nativeDamageQaGate';

// Read PackageManager through the existing native module, not Expo metadata.
// No QA screen, normal App, auth store or network module is loaded here.
const fixtureFlag = process.env.EXPO_PUBLIC_QA_3D_REFERENCE_FIXTURE;
let installedPackage = null;
if (fixtureFlag === '1' && Platform.OS === 'android') {
  try { installedPackage = requireOptionalNativeModule('CarMaziumPlayStore')?.packageName ?? null; }
  catch { /* A requested fixture without native identity must fail closed. */ }
}
const qaMode = nativeDamageQaMode({ fixtureFlag, readOnlyFlag: process.env.EXPO_PUBLIC_QA_READ_ONLY,
  platform: Platform.OS, packageName: installedPackage });

SplashScreen.preventAutoHideAsync().catch(() => {});

let themeApplied = false;
const themeReady = initThemeFromPreference()
  .catch(() => undefined)
  .then(() => {
    themeApplied = true;
  });

function Root() {
  const [ready, setReady] = React.useState(themeApplied);
  React.useEffect(() => {
    if (ready) return undefined;
    let alive = true;
    themeReady.then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, [ready]);
  React.useEffect(() => {
    if (ready && qaMode === 'blocked') SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return null;
  if (qaMode === 'blocked') return React.createElement(View, {
    style: { flex: 1, padding: 32, justifyContent: 'center' },
    accessibilityRole: 'summary',
  }, React.createElement(Text, { accessibilityLabel: 'QA fixture configuration blocked' },
    'QA fixture configuration blocked. This local fixture requires its read-only build flag and the installed uk.carmazium.qa Android package. The normal app has not started.'));
  if (qaMode === 'fixture') {
    const QaRoot = require('./src/qa/Native3dQaRoot').default;
    return React.createElement(QaRoot);
  }
  // Lazy on purpose: this is the first point any screen module evaluates.
  const App = require('./App').default;
  return React.createElement(App);
}

registerRootComponent(Root);
