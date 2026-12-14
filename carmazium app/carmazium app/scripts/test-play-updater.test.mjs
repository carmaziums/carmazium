import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const compile = source => ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  jsx: ts.JsxEmit.React, esModuleInterop: true,
} }).outputText;
const settingsCode = compile(read('../src/components/AndroidUpdateSettings.tsx'));
const playRelease = { versionName: '1.0.2', versionCode: 146,
  url: 'https://play.google.com/store/apps/details?id=uk.carmazium.app' };

test('the legacy Play import path exports the same updater as website Android builds', () => {
  const shared = { currentVersionCode: () => 145, canCheckForUpdates: () => true,
    checkForUpdateStatus: async () => ({ status: 'available', update: playRelease }),
    openGooglePlay: async () => {} };
  const exports = {};
  runInNewContext(compile(read('../src/lib/appUpdater.play.ts')), {
    exports, require: name => { assert.equal(name, './appUpdater'); return shared; },
  });
  for (const name of Object.keys(shared)) assert.equal(exports[name], shared[name]);
});

async function setup({ supported = true, result = {status:'up-to-date',versionCode:145},
  checkThrows = false, openFails = false } = {}) {
  const calls = { checks: 0, opens: 0 };
  const modules = {
    react: React,
    'react-native': { ActivityIndicator: 'Spinner', StyleSheet: { create: x => x },
      Text: 'Text', TouchableOpacity: 'Button', View: 'View' },
    '../constants/colors': { Colors: {} },
    '../constants/typography': { FontFamily: {}, FontSize: {} },
    '../lib/appUpdater': {
      canCheckForUpdates: () => supported,
      currentVersionCode: () => 145,
      checkForUpdateStatus: async () => {
        calls.checks++;
        if (checkThrows) throw Error('Offline');
        return result;
      },
      openGooglePlay: async () => {
        calls.opens++;
        if (openFails) throw Error('Could not open Google Play. Please try again.');
      },
    },
  };
  const exports = {};
  runInNewContext(settingsCode, { exports, Error, require: name => {
    assert.ok(name in modules, name); return modules[name];
  } });
  let tree;
  await act(async () => { tree = create(React.createElement(exports.AndroidUpdateSettings)); });
  const button = label => tree.root.findAllByType('Button')
    .find(node => node.props.accessibilityLabel === label);
  const press = async label => {
    assert.ok(button(label), 'Missing action ' + label);
    await act(async () => { button(label).props.onPress(); });
  };
  const teardown = async () => { await act(async () => tree.unmount()); };
  return { tree, calls, button, press, teardown };
}

test('manual Settings access opens Google Play without requiring an online version check', async () => {
  const h = await setup();
  assert.ok(h.button('Check for updates'));
  assert.ok(h.button('Open Google Play'));
  assert.equal(h.calls.checks, 0);
  await h.press('Open Google Play');
  assert.equal(h.calls.opens, 1);
  assert.equal(h.calls.checks, 0);
  assert.match(JSON.stringify(h.tree.toJSON()), /Choose Update there when it is available for your device/);
  await h.teardown();
});

test('a verified available release changes the action to Update in Google Play', async () => {
  const h = await setup({result:{status:'available',update:playRelease}});
  await h.press('Check for updates');
  assert.equal(h.calls.checks, 1);
  assert.equal(h.calls.opens, 0);
  assert.match(JSON.stringify(h.tree.toJSON()), /Build 146 is available on Google Play/);
  await h.press('Update in Google Play');
  assert.equal(h.calls.opens, 1);
  await h.teardown();
});

test('failed checks remain retryable and never remove manual Google Play access', async () => {
  for (const options of [{result:{status:'error',message:'Could not verify the Play release.'}}, {checkThrows:true}]) {
    const h = await setup(options);
    await h.press('Check for updates');
    assert.ok(h.button('Open Google Play'));
    assert.equal(h.button('Check for updates').props.disabled, false);
    assert.match(JSON.stringify(h.tree.toJSON()), /Could not verify|Unable to check/);
    await h.press('Open Google Play');
    assert.equal(h.calls.opens, 1);
    await h.teardown();
  }
});

test('store launch failure is shown and leaves both Settings actions usable', async () => {
  const h = await setup({openFails:true});
  await h.press('Open Google Play');
  assert.equal(h.calls.opens, 1);
  assert.match(JSON.stringify(h.tree.toJSON()), /Could not open Google Play/);
  assert.equal(h.button('Open Google Play').props.disabled, false);
  assert.equal(h.button('Check for updates').props.disabled, false);
  await h.press('Open Google Play');
  assert.equal(h.calls.opens, 2);
  await h.teardown();
});

test('iOS, Expo Go and preview installations do not display Android update settings', async () => {
  const h = await setup({supported:false});
  assert.equal(h.tree.toJSON(), null);
  assert.equal(h.calls.checks, 0);
  assert.equal(h.calls.opens, 0);
  await h.teardown();
});
