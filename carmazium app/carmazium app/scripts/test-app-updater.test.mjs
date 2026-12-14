import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/appUpdater.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const playUrl = 'https://play.google.com/store/apps/details?id=uk.carmazium.app';
const playRelease = versionCode => ({ versionName: '1.0.2', versionCode, url: playUrl });
const apkRelease = versionCode => ({ versionName: '1.0.2', versionCode, url: `https://www.carmazium.com/downloads/CarMazium-1.0.2-v${versionCode}.apk` });

function loadUpdater({ nativeVersion = 145, manifestVersion = 140, platform = 'android', response = null,
  nativePackage = 'uk.carmazium.app', manifestPackage = 'uk.carmazium.app', httpOk = true,
  fetchError = false, jsonError = false, nativeStore = 'available', browserFails = false } = {}) {
  const calls = { fetches: [], modules: [], playOpens: 0, urls: [] };
  const constants = {
    expoConfig: { android: { package: manifestPackage, versionCode: manifestVersion } },
  };
  const modules = {
    'react-native': { Platform: { OS: platform }, Linking: { openURL: async url => {
      calls.urls.push(url);
      if (browserFails) throw Error('No handler');
    } } },
    'expo-constants': constants,
    'expo-modules-core': { requireOptionalNativeModule: name => {
      calls.modules.push(name);
      if (nativeStore === 'missing') return null;
      return { packageName: nativePackage, versionCode: nativeVersion, openCarMaziumPage: async () => {
        calls.playOpens++;
        if (nativeStore === 'fails') throw Error('Google Play is disabled');
      } };
    } },
  };
  const exports = {};
  runInNewContext(code, {
    exports,
    require: name => { assert.ok(name in modules, 'Unexpected updater dependency: ' + name); return modules[name]; },
    fetch: async (url, options) => {
      calls.fetches.push({ url, options });
      if (fetchError) throw Error('Offline');
      return { ok: httpOk, json: async () => { if (jsonError) throw Error('Invalid JSON'); return response; } };
    },
    AbortController, setTimeout, clearTimeout,
  });
  return { api: exports, calls };
}

test('installed Android version outranks stale Expo metadata and never proposes a downgrade', async () => {
  for (const version of [144, 145]) {
    const current = loadUpdater({ response: { androidPlay: playRelease(version) } });
    assert.equal(current.api.currentVersionCode(), 145);
    assert.equal((await current.api.checkForUpdateStatus()).status, 'up-to-date');
  }
  const newer = loadUpdater({ response: { androidPlay: playRelease(146) } });
  assert.equal((await newer.api.checkForUpdate()).versionCode, 146);
  const staleIdentity = loadUpdater({manifestVersion:999,manifestPackage:'uk.carmazium.qa',response:{androidPlay:playRelease(146)}});
  assert.equal(staleIdentity.api.canCheckForUpdates(), true);
  assert.equal(staleIdentity.api.currentVersionCode(), 145);
  assert.equal((await staleIdentity.api.checkForUpdateStatus()).status, 'available');
});

test('missing build metadata is reported honestly and does not prevent opening Google Play', async () => {
  assert.equal(loadUpdater({ nativeVersion: null, manifestVersion: 140 }).api.currentVersionCode(), 0);
  const unknown = loadUpdater({ nativeVersion: null, manifestVersion: 145 });
  assert.equal((await unknown.api.checkForUpdateStatus()).status, 'error');
  assert.equal(unknown.calls.fetches.length, 0);
  await unknown.api.openGooglePlay();
  assert.equal(unknown.calls.playOpens, 1);
});

test('only verified Google Play metadata can announce an Android update', async () => {
  const legacy = loadUpdater({ response: { android: apkRelease(146) } });
  assert.equal((await legacy.api.checkForUpdateStatus()).status, 'error');
  const candidateAhead = loadUpdater({ response: { android: apkRelease(147), androidPlay: playRelease(145) } });
  assert.equal((await candidateAhead.api.checkForUpdateStatus()).status, 'up-to-date');
  const published = loadUpdater({ response: { android: apkRelease(145), androidPlay: playRelease(146) } });
  assert.equal((await published.api.checkForUpdateStatus()).status, 'available');
  assert.equal(published.calls.fetches[0].url, 'https://www.carmazium.com/api/app-version');
});

test('untrusted version metadata cannot change the fixed official Play destination', () => {
  const { api } = loadUpdater();
  for (const candidate of [
    null, [], apkRelease(146),
    { ...playRelease(146), versionCode: 0 },
    { ...playRelease(146), versionCode: 145.5 },
    { ...playRelease(146), versionCode: 2147483648 },
    { ...playRelease(146), versionName: 'unknown' },
    { ...playRelease(146), url: 'market://details?id=uk.carmazium.app' },
    { ...playRelease(146), url: 'https://other.example/uk.carmazium.app' },
    { ...playRelease(146), url: playUrl + '.different' },
    { ...playRelease(146), url: playUrl + '&redirect=other' },
  ]) assert.equal(api.isTrustedAndroidPlayRelease(candidate), false, JSON.stringify(candidate));
  assert.equal(api.isTrustedAndroidPlayRelease(playRelease(146)), true);
});

test('iOS, Expo Go and differently identified preview apps never check or open Android updates', async () => {
  for (const options of [{platform:'ios'}, {nativeStore:'missing'}, {nativePackage:'host.exp.exponent'}, {nativePackage:'uk.carmazium.qa'}]) {
    const h = loadUpdater({ ...options, response: { androidPlay: playRelease(146) } });
    assert.equal(h.api.canCheckForUpdates(), false);
    assert.equal((await h.api.checkForUpdateStatus()).status, 'unsupported');
    assert.equal(await h.api.checkForUpdate(), null);
    await assert.rejects(h.api.openGooglePlay());
    assert.equal(h.calls.fetches.length, 0);
    assert.equal(h.calls.playOpens, 0);
    assert.equal(h.calls.urls.length, 0);
  }
});

test('network, server and missing or invalid Play metadata remain retryable errors', async () => {
  for (const options of [
    {fetchError:true}, {httpOk:false}, {jsonError:true}, {response:null},
    {response:{androidPlay:apkRelease(146)}}, {response:{androidPlay:{versionCode:146}}},
  ]) {
    const h = loadUpdater(options);
    assert.equal((await h.api.checkForUpdateStatus()).status, 'error');
    await h.api.openGooglePlay();
    assert.equal(h.calls.playOpens, 1, 'manual Play access remains available after a failed check');
  }
});

test('Google Play native helper is preferred and never receives a caller-controlled URI', async () => {
  const h = loadUpdater();
  await h.api.openGooglePlay();
  assert.ok(h.calls.modules.length > 0);
  assert.ok(h.calls.modules.every(name => name === 'CarMaziumPlayStore'));
  assert.equal(h.calls.playOpens, 1);
  assert.deepEqual(h.calls.urls, []);
});

test('missing or disabled Play app falls back only to the official HTTPS listing', async () => {
  const h = loadUpdater({nativeStore:'fails'});
  await h.api.openGooglePlay();
  assert.deepEqual(h.calls.urls, [playUrl]);
});

test('failure of both store and official web fallback is surfaced for retry', async () => {
  const h = loadUpdater({nativeStore:'fails',browserFails:true});
  await assert.rejects(h.api.openGooglePlay(), /Could not open Google Play/);
  assert.deepEqual(h.calls.urls, [playUrl]);
  assert.equal(h.calls.playOpens, 1);
});