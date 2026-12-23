const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { act, create: render } = require('react-test-renderer');
const { create } = require('zustand');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function load(file, modules = {}) {
  const code = ts.transpileModule(readFileSync(path.join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true }, reportDiagnostics: true,
  });
  assert.equal(code.diagnostics.length, 0);
  const exports = {};
  runInNewContext(code.outputText, { exports, Error, require(name) { assert.ok(name in modules, name); return modules[name]; } });
  return exports;
}
function harness() {
  const model = load('lib/nativeWorkspace.ts');
  const workspace = load('store/workspaceStore.ts', { zustand: { create }, '../lib/nativeWorkspace': model });
  const store = workspace.useWorkspaceStore;
  const profile = { id: 'actor', role: 'DEALER', dealerProfile: { id: 'business', companyName: 'Private business', isVerified: true } };
  store.getState().reconcileProfile(profile);
  const alerts = [];
  const { WorkspaceSelector } = load('components/WorkspaceSelector.tsx', {
    react: React, 'react-native': { View:'View', Text:'Text', TouchableOpacity:'TouchableOpacity', ScrollView:'ScrollView', Modal:'Modal', StyleSheet:{create:x=>x}, Alert:{alert:(...args)=>alerts.push(args)} },
    'react-native-safe-area-context': {useSafeAreaInsets:()=>({top:0,bottom:0})},
    '../store/authStore': {useAuthStore:fn=>fn({refreshWorkspaces:async()=>{}})},
    '../store/workspaceStore':workspace, '../constants/colors':{Colors:{}}, '../constants/typography':{FontFamily:{},FontSize:{}}, '../constants/spacing':{Radius:{},Spacing:{}}, './BrandIcon':{Ionicons:'Icon'}
  });
  return { store, profile, alerts, WorkspaceSelector };
}
test('workspace chooser hides private names and closes its open modal during profile recovery', async () => {
  const h = harness(); let tree;
  await act(async()=>{tree=render(React.createElement(h.WorkspaceSelector));});
  assert.match(JSON.stringify(tree.toJSON()), /Private business/);
  await act(async()=>tree.root.findByProps({accessibilityLabel:'Choose Personal or Work workspace'}).props.onPress());
  assert.equal(tree.root.findByType('Modal').props.visible,true);
  await act(async()=>h.store.getState().suspend());
  assert.equal(tree.toJSON(),null);
  await act(async()=>h.store.getState().reconcileProfile(h.profile));
  assert.equal(tree.root.findByType('Modal').props.visible,false);
  assert.match(JSON.stringify(tree.toJSON()), /Private business/);
  await act(async()=>tree.unmount());
});
test('previous chooser confirmation cannot change a workspace during account recovery', async () => {
  const h = harness(); let tree;
  await act(async()=>{tree=render(React.createElement(h.WorkspaceSelector));});
  const personal = h.store.getState().choices.find(x=>x.id==='personal');
  await act(async()=>tree.root.findByProps({accessibilityLabel:personal.label}).props.onPress());
  assert.equal(h.alerts.length,1);
  await act(async()=>h.store.getState().suspend());
  await act(async()=>h.alerts[0][2][1].onPress());
  assert.equal(h.store.getState().selected.id,'dealer:business');
  assert.equal(tree.toJSON(),null);
  await act(async()=>tree.unmount());
});