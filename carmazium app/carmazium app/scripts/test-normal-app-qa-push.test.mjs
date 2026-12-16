import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/pushNotifications.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;
const plain = value => JSON.parse(JSON.stringify(value));

function registration(env = {}, permission = 'granted', requestedPermission = 'granted') {
  const calls = [];
  const exports = {};
  const record = (name, result) => async (...args) => {
    calls.push({ name, args: plain(args) });
    return result;
  };
  const modules = {
    'react-native': { Platform: { OS: 'android' } },
    'expo-device': { isDevice: true },
    'expo-constants': { expoConfig: { extra: { eas: { projectId: 'synthetic-project' } } } },
    'expo-notifications': {
      setNotificationHandler() {},
      AndroidImportance: { MAX: 5, HIGH: 4 },
      setNotificationChannelAsync: record('channel'),
      getPermissionsAsync: record('permission', { status: permission }),
      requestPermissionsAsync: record('requestPermission', { status: requestedPermission }),
      getExpoPushTokenAsync: record('expoToken', { data: 'synthetic-expo-token' }),
    },
    './apiClient': { apiClient: record('api') },
    '../constants/colors': { Colors: { accent: '#123456' } },
  };
  runInNewContext(compiled, {
    exports,
    process: { env },
    require(name) {
      if (!(name in modules)) throw new Error('Unmocked dependency: ' + name);
      return modules[name];
    },
    fetch() { throw new Error('External network is forbidden in this test'); },
  });
  return { calls, run: () => exports.registerForPushNotifications('synthetic-user') };
}

test('explicit normal-app QA on exact loopback host exits before permissions, Expo token and API calls', async () => {
  const fixture = registration({
    EXPO_PUBLIC_NORMAL_APP_QA_DISABLE_PUSH: '1',
    EXPO_PUBLIC_API_URL: 'http://127.0.0.1:3110',
  }, 'undetermined');
  assert.equal(await fixture.run(), null);
  assert.deepEqual(fixture.calls, []);
});

test('ordinary production registration retains channels, Expo token and authenticated token persistence', async () => {
  const fixture = registration({ EXPO_PUBLIC_API_URL: 'https://api.carmazium.example' });
  assert.equal(await fixture.run(), 'synthetic-expo-token');
  assert.deepEqual(fixture.calls.map(call => call.name), ['channel', 'channel', 'channel', 'permission', 'expoToken', 'api']);
  assert.deepEqual(fixture.calls.slice(0, 3).map(call => call.args[0]), ['carmazium-default', 'carmazium-bids', 'carmazium-messages']);
  assert.deepEqual(fixture.calls[4].args, [{ projectId: 'synthetic-project' }]);
  assert.deepEqual(fixture.calls[5].args, ['/users/me', {
    method: 'PATCH',
    body: JSON.stringify({ preferences: { expoPushToken: 'synthetic-expo-token' } }),
  }]);
});

for (const api of [
  'https://api.carmazium.example',
  'http://127.0.0.1:3111',
  'http://localhost:3110',
  'http://127.0.0.1:3110/',
  'http://127.0.0.1:3110/api',
  'http://127.0.0.1:3110@external.example',
  undefined,
]) {
  test('QA flag cannot suppress registration outside the exact host: ' + String(api), async () => {
    const fixture = registration({
      EXPO_PUBLIC_NORMAL_APP_QA_DISABLE_PUSH: '1',
      EXPO_PUBLIC_API_URL: api,
    });
    assert.equal(await fixture.run(), 'synthetic-expo-token');
    assert.equal(fixture.calls.filter(call => call.name === 'expoToken').length, 1);
    assert.equal(fixture.calls.filter(call => call.name === 'api').length, 1);
  });
}

test('local host alone or malformed opt-in does not silently disable push', async () => {
  for (const flag of [undefined, '', '0', 'true', '1 ']) {
    const fixture = registration({
      EXPO_PUBLIC_NORMAL_APP_QA_DISABLE_PUSH: flag,
      EXPO_PUBLIC_API_URL: 'http://127.0.0.1:3110',
    });
    assert.equal(await fixture.run(), 'synthetic-expo-token');
  }
});

test('ordinary denied permission still requests once and never registers a token', async () => {
  const fixture = registration({}, 'undetermined', 'denied');
  assert.equal(await fixture.run(), null);
  assert.deepEqual(fixture.calls.map(call => call.name), ['channel', 'channel', 'channel', 'permission', 'requestPermission']);
});
