const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { create: createStore } = require('zustand');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function load(file, modules) {
  const source = readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  assert.equal(compiled.diagnostics.length, 0);
  const exports = {};
  runInNewContext(compiled.outputText, { exports, Date, Error, require(name) {
    assert.ok(name in modules, 'Unexpected module: ' + name); return modules[name];
  } });
  return exports;
}
function harness() {
  const useWorkspaceStore = createStore(() => ({ generation: 1, userId: 'a', header: 'dealer:one' }));
  const captureWorkspace = () => useWorkspaceStore.getState();
  const workspace = { useWorkspaceStore, captureWorkspace,
    workspaceIsCurrent: s => s.generation === captureWorkspace().generation && s.userId === captureWorkspace().userId,
    workspaceChangedError: () => new Error('WORKSPACE_CHANGED') };
  let respond = async () => ({ success: true, data: { dealerProfileId: 'one', permissions: ['VIEW_TRADE'] } });
  let calls = 0;
  const api = load('lib/dealerAccessApi.ts', { '../store/workspaceStore': workspace,
    './apiClient': { apiClient: async () => { calls++; return respond(); } } });
  return { workspace, api, setResponse: f => { respond = f; }, calls: () => calls,
    switchTo: (generation, header, userId = 'a') => useWorkspaceStore.setState({ generation, header, userId }) };
}
test('cache is isolated by workspace generation; mismatched dealer denied', async () => {
  const h = harness();
  await h.api.getDealerAccess(); await h.api.getDealerAccess(); assert.equal(h.calls(), 1);
  h.switchTo(2, 'dealer:two');
  await assert.rejects(h.api.getDealerAccess(), /selected workplace/); assert.equal(h.calls(), 2);
});
test('malformed or unsuccessful permissions fail closed and do not cache', async () => {
  const h = harness();
  for (const invalid of [{ success: false, data: null }, { success: true, data: { dealerProfileId: 'one' } }]) {
    h.setResponse(async () => invalid);
    await assert.rejects(h.api.getDealerAccess(), /permissions could not be verified/);
  }
  assert.equal(h.calls(), 2);
});
test('stale permission response after workspace change is rejected', async () => {
  const h = harness(); let resolve;
  h.setResponse(() => new Promise(r => { resolve = r; }));
  const pending = h.api.getDealerAccess(); h.switchTo(2, 'dealer:two');
  resolve({ success: true, data: { dealerProfileId: 'one', permissions: ['VIEW_TRADE'] } });
  await assert.rejects(pending, /WORKSPACE_CHANGED/);
});
test('hook never renders previous workspace permissions during generation switch or disable', async () => {
  const h = harness();
  let resolve;
  const records = [];
  const hook = load('hooks/useDealerAccess.ts', { react: React, '../store/workspaceStore': h.workspace,
    '../lib/dealerAccessApi': h.api }).useDealerAccess;
  function Probe({ enabled }) {
    const result = hook(enabled);
    records.push({ generation: h.workspace.captureWorkspace().generation, enabled,
      access: result.access?.dealerProfileId, permission: result.hasPermission('VIEW_TRADE') });
    return null;
  }
  let tree;
  await act(async () => { tree = create(React.createElement(Probe, { enabled: true })); });
  assert.equal(records.at(-1).permission, true);
  h.setResponse(() => new Promise(r => { resolve = r; }));
  await act(async () => { h.switchTo(2, 'dealer:two'); });
  assert.ok(records.filter(r => r.generation === 2).every(r => !r.permission && !r.access));
  await act(async () => { resolve({ success: true, data: { dealerProfileId: 'two', permissions: ['VIEW_TRADE'] } }); });
  assert.equal(records.at(-1).access, 'two');
  await act(async () => { tree.update(React.createElement(Probe, { enabled: false })); });
  assert.ok(records.filter(r => !r.enabled).every(r => !r.permission && !r.access));
  await act(async () => { tree.unmount(); });
});