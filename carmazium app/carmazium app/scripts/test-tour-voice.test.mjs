import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function mount({ configureAudio = async () => {}, seek = async () => {}, initialAppState = 'active' } = {}) {
  const calls = [];
  let onAppState, timeout, setAudioStatus, tokenReads = 0, released = false;
  const player = {
    isLoaded: false,
    get released() { return released; },
    replace(source) {
      assert.ok(source !== null, 'Expo Audio rejects replace(null) on Android');
      assert.equal(released, false, 'replacing released player');
      this.isLoaded = false; // Loading a remote source takes time.
      calls.push(['source', source]);
      setAudioStatus?.({ isLoaded: false, playing: false });
    },
    play() {
      assert.equal(released, false, 'playing released player');
      assert.equal(this.isLoaded, true, 'must wait for audio to load before play()');
      calls.push(['play']);
    },
    pause() {
      assert.equal(released, false, 'pausing released player');
      assert.equal(this.isLoaded, true, 'must not pause an unloaded player');
      calls.push(['pause']);
    },
    async seekTo(position) { calls.push(['seek', position]); await seek(); },
  };
  const modules = {
    react: React,
    'react-native': {
      View: 'View', Text: 'Text', Switch: 'Switch', TouchableOpacity: 'Button',
      AppState: { currentState: initialAppState, addEventListener(event, fn) { onAppState = fn; return { remove() { onAppState = undefined; } }; } },
    },
    'expo-audio': {
      async setAudioModeAsync(mode) { calls.push(['mode', mode]); await configureAudio(); },
      useAudioPlayer: () => { React.useEffect(() => () => { released = true; }, []); return player; },
      useAudioPlayerStatus: () => {
        const [status, setStatus] = React.useState({ isLoaded: false, playing: false });
        setAudioStatus = setStatus;
        return status;
      },
    },
    'expo-crypto': {
      CryptoDigestAlgorithm: { SHA256: 'sha256' },
      digestStringAsync: async (algorithm, text) => text === 'First' ? 'first-approved-hash' : 'second-approved-hash',
    },
    '../lib/supabase': { getAccessToken: async () => { tokenReads++; return 'synthetic-test-token'; } },
    '../constants/colors': { Colors: {} },
  };
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/NativeTourVoice.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText, {
    exports, process: { env: {} },
    setTimeout(fn) { timeout = fn; return 1; },
    clearTimeout() {},
    require(name) { assert.ok(name in modules, name); return modules[name]; },
  });
  let tree;
  await act(async () => { tree = create(React.createElement(exports.NativeTourVoice, { text: 'First' })); });
  return {
    tree, calls, player, get tokenReads() { return tokenReads; },
    enable: () => act(async () => tree.root.findByType('Switch').props.onValueChange(true)),
    disable: () => act(async () => tree.root.findByType('Switch').props.onValueChange(false)),
    changeStep: () => act(async () => tree.update(React.createElement(exports.NativeTourVoice, { text: 'Second' }))),
    loaded: () => act(async () => { player.isLoaded = true; setAudioStatus({ isLoaded: true, playing: false }); }),
    finished: () => act(async () => { player.isLoaded = true; setAudioStatus({ isLoaded: true, playing: false, didJustFinish: true }); }),
    background: () => act(async () => { modules['react-native'].AppState.currentState = 'background'; onAppState?.('background'); }),
    foreground: () => act(async () => { modules['react-native'].AppState.currentState = 'active'; onAppState?.('active'); }),
    expire: () => act(async () => timeout()),
    retry: () => act(async () => tree.root.findByType('Button').props.onPress()),
  };
}

test('opt-in requests authenticated narration but never plays before loading', async () => {
  const h = await mount();
  assert.equal(h.tokenReads, 0);
  await h.enable();
  const source = h.calls.find(call => call[0] === 'source')[1];
  assert.ok(source.uri.endsWith('/ai/tour-narration/first-approved-hash'));
  assert.equal(source.headers.Authorization, 'Bearer synthetic-test-token');
  assert.equal(h.calls.some(call => call[0] === 'play'), false);
  await h.loaded();
  assert.equal(h.calls.filter(call => call[0] === 'play').length, 1);
  await act(async () => h.tree.unmount());
  assert.equal(h.player.released, true);
  assert.ok(h.calls.every(call => call[1] !== null), 'never unload the native player with replace(null)');
});

test('Next, Back, and backgrounding never play an unloaded or released native handle', async () => {
  const h = await mount();
  await h.enable();
  await h.loaded();
  h.calls.length = 0;
  await h.changeStep();
  assert.equal(h.calls[0][0], 'pause');
  assert.ok(h.calls.find(call => call[1]?.uri?.endsWith('second-approved-hash')));
  assert.equal(h.calls.some(call => call[0] === 'play'), false);
  await h.loaded();
  assert.equal(h.calls.filter(call => call[0] === 'play').length, 1);
  await h.background();
  assert.equal(h.calls.at(-1)[0], 'pause');
  await act(async () => h.tree.unmount());
  assert.equal(h.player.released, true);
});

test('switching off stops only a loaded player and does not prevent replay', async () => {
  const h = await mount();
  await h.enable();
  await h.loaded();
  h.calls.length = 0;
  await h.disable();
  assert.deepEqual(h.calls.map(call => call[0]), ['pause']);
  await h.enable();
  assert.equal(h.calls.some(call => call[0] === 'play'), false);
  await h.loaded();
  assert.equal(h.calls.filter(call => call[0] === 'play').length, 1);
  await act(async () => h.tree.unmount());
});

test('a timed out audio load does not touch an unloaded handle and offers retry', async () => {
  const h = await mount();
  await h.enable();
  h.calls.length = 0;
  await h.expire();
  assert.equal(h.calls.length, 0);
  assert.ok(h.tree.root.findAllByType('Text').some(node => node.children.join('').includes('Try voice again')));
  await h.retry();
  assert.ok(h.calls.some(call => call[0] === 'source'));
  await act(async () => h.tree.unmount());
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('opt-in configures audible iOS playback without recording or background audio before loading', async () => {
  const configured = deferred();
  const h = await mount({ configureAudio: () => configured.promise });
  assert.equal(h.calls.length, 0, 'audio remains inactive until the user opts in');
  await h.enable();
  const mode = h.calls.find(call => call[0] === 'mode')?.[1];
  assert.ok(mode, 'explicitly configure the native audio session');
  assert.equal(mode.playsInSilentMode, true);
  assert.equal(mode.allowsRecording, false);
  assert.equal(mode.shouldPlayInBackground, false);
  assert.equal(h.calls.some(call => call[0] === 'source'), false, 'wait for audio-session configuration');
  await act(async () => configured.resolve());
  assert.ok(h.calls.some(call => call[0] === 'source'));
  await h.loaded();
  assert.ok(h.calls.some(call => call[0] === 'play'));
  await act(async () => h.tree.unmount());
});

test('audio-session failure offers retry and a disabled pending setup cannot start narration', async () => {
  let fail = true;
  const h = await mount({ configureAudio: async () => { if (fail) throw Error('audio unavailable'); } });
  await h.enable();
  assert.equal(h.calls.some(call => call[0] === 'source'), false);
  assert.ok(h.tree.root.findAllByType('Text').some(node => node.children.join('').includes('Try voice again')));
  fail = false;
  await h.retry();
  assert.ok(h.calls.some(call => call[0] === 'source'));
  await act(async () => h.tree.unmount());

  const configured = deferred();
  const pending = await mount({ configureAudio: () => configured.promise });
  await pending.enable();
  await pending.disable();
  await act(async () => configured.resolve());
  assert.equal(pending.calls.some(call => call[0] === 'source' || call[0] === 'play'), false);
  await act(async () => pending.tree.unmount());
});

test('an audio load completing after backgrounding never starts until the user presses Play', async () => {
  const h = await mount();
  await h.enable();
  await h.background();
  await h.loaded();
  assert.equal(h.calls.some(call => call[0] === 'play'), false);
  await h.foreground();
  assert.equal(h.calls.some(call => call[0] === 'play'), false, 'returning to the app does not start unsolicited audio');
  await h.retry();
  assert.equal(h.calls.filter(call => call[0] === 'play').length, 1);
  await act(async () => h.tree.unmount());
});

test('backgrounding during audio-session preparation also cancels autoplay', async () => {
  const configured = deferred();
  const h = await mount({ configureAudio: () => configured.promise });
  await h.enable();
  await h.background();
  await act(async () => configured.resolve());
  await h.loaded();
  assert.equal(h.calls.some(call => call[0] === 'play'), false);
  await act(async () => h.tree.unmount());
});

test('replay waits for rewind completion before playing a finished narration', async () => {
  const rewind = deferred();
  const h = await mount({ seek: () => rewind.promise });
  await h.enable();
  await h.loaded();
  await h.finished();
  h.calls.length = 0;
  await h.retry();
  assert.equal(h.calls.find(call => call[0] === 'seek')?.[1], 0);
  assert.equal(h.calls.some(call => call[0] === 'play'), false, 'do not play the old end position');
  await act(async () => rewind.resolve());
  assert.equal(h.calls.filter(call => call[0] === 'play').length, 1);
  await act(async () => h.tree.unmount());
});

for (const cancel of ['disable', 'changeStep', 'background', 'unmount']) {
  test(`a pending replay cannot play after ${cancel}`, async () => {
    const rewind = deferred();
    const h = await mount({ seek: () => rewind.promise });
    await h.enable();
    await h.loaded();
    await h.finished();
    await h.retry();
    if (cancel === 'unmount') await act(async () => h.tree.unmount());
    else await h[cancel]();
    h.calls.length = 0;
    await act(async () => rewind.resolve());
    assert.equal(h.calls.some(call => call[0] === 'play'), false);
    if (cancel !== 'unmount') await act(async () => h.tree.unmount());
  });
}

test('opting in after returning to the foreground reads the current app state', async () => {
  const h = await mount({ initialAppState: 'background' });
  await h.foreground();
  await h.enable();
  await h.loaded();
  assert.equal(h.calls.filter(call => call[0] === 'play').length, 1);
  await act(async () => h.tree.unmount());
});

test('the prior topic cannot be played while the next narration is preparing', async () => {
  const configured = deferred();
  let configurations = 0;
  const h = await mount({ configureAudio: () => ++configurations === 1 ? Promise.resolve() : configured.promise });
  await h.enable();
  await h.loaded();
  await h.changeStep();
  assert.equal(h.tree.root.findByType('Button').props.disabled, true);
  h.calls.length = 0;
  await h.retry();
  assert.equal(h.calls.some(call => call[0] === 'play'), false);
  await act(async () => configured.resolve());
  await h.loaded();
  assert.equal(h.calls.filter(call => call[0] === 'play').length, 1);
  await act(async () => h.tree.unmount());
});
