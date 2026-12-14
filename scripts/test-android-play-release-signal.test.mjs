import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function loadModule(path, dependencies = {}, env = {}) {
  const exports = {};
  const code = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, {
    exports, URL, process: { env },
    require: name => {
      assert.ok(Object.hasOwn(dependencies, name), 'Unexpected dependency: ' + name);
      return dependencies[name];
    },
    fetch: () => { throw new Error('Release metadata must not infer availability from a remote artifact.'); },
  });
  return exports;
}

const playModule = loadModule('src/lib/androidPlayRelease.ts');
const publishedPlay = JSON.parse(JSON.stringify(playModule.PUBLISHED_ANDROID_PLAY_RELEASE));
const playUrl = 'https://play.google.com/store/apps/details?id=uk.carmazium.app';
const checksum = 'a'.repeat(64);
const apkEnv = code => ({
  NEXT_PUBLIC_CARMAZIUM_ANDROID_APK_RELEASE_APPROVED: 'true',
  NEXT_PUBLIC_CARMAZIUM_ANDROID_APK_URL: 'https://www.carmazium.com/downloads/CarMazium-1.0.2-v' + code + '.apk',
  NEXT_PUBLIC_CARMAZIUM_ANDROID_APK_SHA256: checksum,
});

function getResponse(env = {}) {
  const links = loadModule('src/lib/mobileAppDownloads.ts', {}, env);
  const route = loadModule('src/app/api/app-version/route.ts', {
    '@/lib/mobileAppDownloads': links,
    '@/lib/androidPlayRelease': playModule,
    'next/server': {
      NextResponse: { json: (body, options) => new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json', ...options.headers },
      }) },
    },
  }, env);
  return route.GET();
}

test('the published Play signal identifies the original app with a valid native build', async () => {
  const response = getResponse();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.androidPlay, publishedPlay);
  assert.equal(body.androidPlay.url, playUrl);
  assert.match(body.androidPlay.versionName, /^\d+\.\d+\.\d+$/);
  assert.ok(Number.isSafeInteger(body.androidPlay.versionCode));
  assert.ok(body.androidPlay.versionCode > 0 && body.androidPlay.versionCode <= 2147483647);
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=60');
});

test('legacy APK clients retain the same truthful release payload during migration', async () => {
  const env = apkEnv(145);
  const body = await getResponse(env).json();
  assert.deepEqual(body.android, {
    versionName: '1.0.2',
    versionCode: 145,
    url: env.NEXT_PUBLIC_CARMAZIUM_ANDROID_APK_URL,
    sha256: checksum,
  });
  assert.deepEqual(body.androidPlay, publishedPlay);
  assert.notEqual(body.android.url, body.androidPlay.url);
});

test('a newer or older website APK cannot advance or replace the published Play signal', async () => {
  for (const code of [1, publishedPlay.versionCode, publishedPlay.versionCode + 1, 9999]) {
    const env = apkEnv(code);
    const body = await getResponse(env).json();
    assert.equal(body.android.versionCode, code);
    assert.equal(body.android.url, env.NEXT_PUBLIC_CARMAZIUM_ANDROID_APK_URL);
    assert.deepEqual(body.androidPlay, publishedPlay);
  }
});

test('missing, unapproved or invalid website APK settings do not hide the verified Play release', async () => {
  for (const env of [
    {},
    { ...apkEnv(146), NEXT_PUBLIC_CARMAZIUM_ANDROID_APK_RELEASE_APPROVED: 'false' },
    { ...apkEnv(146), NEXT_PUBLIC_CARMAZIUM_ANDROID_APK_SHA256: 'invalid' },
    { ...apkEnv(146), NEXT_PUBLIC_CARMAZIUM_ANDROID_APK_URL: 'https://example.com/CarMazium-1.0.2-v146.apk' },
  ]) {
    const body = await getResponse(env).json();
    assert.equal(body.android, null);
    assert.deepEqual(body.androidPlay, publishedPlay);
  }
});

test('download-page settings cannot redirect the updater to a different Play app or infer its version', async () => {
  const body = await getResponse({
    ...apkEnv(9999),
    NEXT_PUBLIC_CARMAZIUM_ANDROID_APP_URL: 'https://play.google.com/store/apps/details?id=uk.other.app',
    NEXT_PUBLIC_CARMAZIUM_ANDROID_APP_VERSION_CODE: '9999',
  }).json();
  assert.deepEqual(body.androidPlay, publishedPlay);
  assert.equal(body.androidPlay.url, playUrl);
});
