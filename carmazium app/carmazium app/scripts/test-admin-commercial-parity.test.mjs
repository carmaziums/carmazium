import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function compile(path, modules = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  runInNewContext(code, { exports, Intl, Date, encodeURIComponent, require(name) {
    assert.ok(name in modules, `Unexpected module ${name}`);
    return modules[name];
  } });
  return exports;
}
const report = compile('../src/lib/adminCommercial.ts');
const kyc = compile('../src/lib/kycReviewAge.ts');
const fixture = {
  fromDay: '2026-12-01', toDay: '2026-12-18', previousFrom: '2026-11-13', previousTo: '2026-11-30',
  generatedAt: '2026-12-18T13:00:00.000Z',
  current: { paidCommissionGBP: 123.45, newAccounts: 4, 'A "quoted", metric': 2 },
  previous: { paidCommissionGBP: 98.01, newAccounts: 0 }, snapshot: { verifiedDealers: 3 },
  limitations: ['Recorded fees, not net profit.', 'A "quoted" limitation\nwith a new line.'],
};

test('report date validation matches inclusive backend range, leap years and invalid input', () => {
  assert.equal(report.commercialPeriodError('2024-01-01', '2024-12-31'), null);
  assert.equal(report.commercialPeriodError('2026-03-29', '2026-03-29'), null);
  for (const [from, to] of [
    ['2026-02-29', '2026-03-01'], ['2026-02-30', '2026-03-01'], ['2026-01-02', '2026-01-01'],
    ['2026-01-01', '2027-01-02'], ['', '2026-01-01'], ['2026-1-1', '2026-01-01'],
  ]) assert.ok(report.commercialPeriodError(from, to), `${from} to ${to}`);
  assert.equal(report.commercialMonthRange('2024-02').to, '2024-02-29');
  assert.equal(report.commercialMonthRange('2026-02').to, '2026-02-28');
  assert.equal(report.commercialMonthRange('2026-13'), null);
  assert.equal(report.commercialMonthRange('2026-00'), null);
  assert.equal(report.commercialToday(new Date('2026-07-01T23:30:00Z')), '2026-07-02');
});

test('an incomplete report cannot be presented as successful or exported', () => {
  assert.equal(report.readCommercialReport(fixture), fixture);
  for (const value of [null, {}, { ...fixture, current: null }, { ...fixture, previous: [] },
    { ...fixture, generatedAt: 'bad-date' }, { ...fixture, current: { paidCommissionGBP: NaN } },
    { ...fixture, snapshot: { accounts: '10' } }, { ...fixture, limitations: [null] }]) {
    assert.throws(() => report.readCommercialReport(value), /incomplete/);
  }
  assert.equal(report.formatCommercialValue('paidCommissionGBP', 1234.5), '£1,234.50');
  assert.equal(report.formatCommercialValue('newAccounts', 1234), '1,234');
});

test('CSV retains exact actual website fields, labels, comparison, snapshot and limitations', () => {
  const source = readFileSync(new URL('../../../src/app/dashboard/admin/commercial/page.tsx', import.meta.url), 'utf8');
  const tree = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let labels, download;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'labels') labels = node.initializer.getText(tree);
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'download') download = node.getText(tree);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.ok(labels && download, 'Actual web export function remains available for the parity check');
  let actual;
  let clicked = false;
  const link = { click() { clicked = true; } };
  runInNewContext(`const labels = ${labels}; ${download}; download();`, {
    report: fixture,
    Blob: class { constructor(parts) { actual = parts.join(''); } },
    URL: { createObjectURL() { return 'blob:synthetic-test'; }, revokeObjectURL() {} },
    document: { createElement() { return link; } },
  });
  assert.ok(clicked);
  assert.equal(report.commercialCsv(fixture), actual);
  assert.match(actual, /123\.45/);
  assert.match(actual, /verified dealer profiles/i);
  assert.match(actual, /A ""quoted"" limitation/);
});

test('KYC cue changes at 48 hours only for pending records and never invents missing dates', () => {
  const submitted = '2026-12-16T13:00:00Z';
  assert.equal(kyc.kycReviewAge(submitted, 'PENDING', Date.parse('2026-12-18T12:59:59Z')).overdue, false);
  const overdue = kyc.kycReviewAge(submitted, 'PENDING', Date.parse('2026-12-18T13:00:00Z'));
  assert.equal(overdue.overdue, true);
  assert.match(overdue.label, /2 days.*48-hour target/);
  assert.equal(kyc.kycReviewAge(submitted, 'REJECTED', Date.parse('2026-12-19T13:00:00Z')).overdue, false);
  assert.equal(kyc.kycReviewAge('invalid', 'PENDING').label, 'Submission time unavailable');
  assert.equal(kyc.kycReviewAge(submitted, 'PENDING', Date.parse('2026-12-15T13:00:00Z')).label, '0 hours since submission');
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function screenHarness({ request = async () => ({ data: fixture }), available = async () => true } = {}) {
  let auth = { user: { id: 'synthetic-admin' }, accountRole: 'admin' };
  const written = [], shared = [], deleted = [], urls = [];
  const useAuthStore = select => select(auth);
  useAuthStore.getState = () => auth;
  const { AdminCommercialScreen: Screen } = compile('../src/screens/admin/AdminCommercialScreen.tsx', {
    react: React,
    'react-native': { ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: value => value } },
    'expo-file-system/legacy': { cacheDirectory: 'file:///synthetic-cache/', EncodingType: { UTF8: 'utf8' },
      writeAsStringAsync: async (file, body) => written.push({ file, body }), deleteAsync: async file => deleted.push(file) },
    'expo-sharing': { isAvailableAsync: available, shareAsync: async file => shared.push(file) },
    '../../components/Button': { Button: 'Button' }, '../../components/ui/ErrorBanner': { ErrorBanner: 'ErrorBanner' },
    '../../constants/colors': { Colors: {} }, '../../constants/typography': { FontFamily: {} },
    '../../hooks/useTabBarClearance': { useTabBarClearance: () => 0 },
    '../../lib/apiClient': { apiClient: url => { urls.push(url); return request(); } },
    '../../lib/adminCommercial': report, '../../store/authStore': { useAuthStore },
    './adminShared': { AdminHeader: 'AdminHeader', adminStyles: {} },
  });
  return { Screen, written, shared, deleted, urls, setAuth(value) { auth = value; } };
}
const screenElement = h => React.createElement(h.Screen, { navigation: { goBack() {} } });
const button = (tree, label) => tree.root.findAllByType('Button').find(node => node.props.label === label);

test('actual native screen uses the admin endpoint and exports only the returned report', async () => {
  const h = screenHarness();
  let tree;
  await act(async () => { tree = create(screenElement(h)); });
  assert.equal(h.urls.length, 0, 'Opening screen does not fetch or export automatically');
  await act(async () => button(tree, 'Load report').props.onPress());
  assert.match(h.urls[0], /^\/admin\/commercial-performance\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/);
  assert.equal(button(tree, 'Export CSV').props.disabled, false);
  await act(async () => button(tree, 'Export CSV').props.onPress());
  assert.equal(h.written.length, 1);
  assert.equal(h.written[0].body, report.commercialCsv(fixture));
  assert.equal(h.shared[0], h.written[0].file);
  assert.equal(h.deleted[0], h.written[0].file, 'Temporary report is removed after share-sheet completion');
  await act(async () => tree.unmount());
});

test('a delayed response from a previous admin cannot populate another account', async () => {
  const pending = deferred();
  const h = screenHarness({ request: () => pending.promise });
  let tree;
  await act(async () => { tree = create(screenElement(h)); });
  await act(async () => button(tree, 'Load report').props.onPress());
  h.setAuth({ user: { id: 'different-user' }, accountRole: 'buyer' });
  await act(async () => tree.update(screenElement(h)));
  await act(async () => pending.resolve({ data: fixture }));
  assert.equal(button(tree, 'Export CSV').props.disabled, true);
  assert.equal(h.shared.length, 0);
  await act(async () => tree.unmount());
});

test('logout while preparing export stops file creation and sharing', async () => {
  const pending = deferred();
  const h = screenHarness({ available: () => pending.promise });
  let tree;
  await act(async () => { tree = create(screenElement(h)); });
  await act(async () => button(tree, 'Load report').props.onPress());
  await act(async () => button(tree, 'Export CSV').props.onPress());
  h.setAuth({ user: null, accountRole: null });
  await act(async () => tree.update(screenElement(h)));
  await act(async () => pending.resolve(true));
  assert.equal(h.written.length, 0);
  assert.equal(h.shared.length, 0);
  await act(async () => tree.unmount());
});

test('switching administrators before a React render fences a pending response', async () => {
  const pending = deferred();
  const h = screenHarness({ request: () => pending.promise });
  let tree;
  await act(async () => { tree = create(screenElement(h)); });
  await act(async () => button(tree, 'Load report').props.onPress());
  h.setAuth({ user: { id: 'another-admin' }, accountRole: 'admin' });
  await act(async () => pending.resolve({ data: fixture }));
  assert.equal(button(tree, 'Export CSV').props.disabled, true);
  await act(async () => tree.unmount());
});

test('switching administrators before React renders fences a pending export', async () => {
  const pending = deferred();
  const h = screenHarness({ available: () => pending.promise });
  let tree;
  await act(async () => { tree = create(screenElement(h)); });
  await act(async () => button(tree, 'Load report').props.onPress());
  await act(async () => button(tree, 'Export CSV').props.onPress());
  h.setAuth({ user: { id: 'another-admin' }, accountRole: 'admin' });
  await act(async () => pending.resolve(true));
  assert.equal(h.written.length, 0);
  assert.equal(h.shared.length, 0);
  await act(async () => tree.unmount());
});
