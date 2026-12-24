import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Existing screen-focused tests run in one unchanged workspace. Load the real
// scope wrapper against that fixed fixture; switching/races use the real store
// in test-native-workspaces.test.mjs.
const snapshot = { userId: 'fixture-user', id: 'personal', generation: 0, header: 'personal' };
const scopeExports = {};
runInNewContext(ts.transpileModule(readFileSync(new URL('../../src/lib/nativeWorkspaceScope.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: scopeExports, require(name) {
  if (name !== '../store/workspaceStore') throw Error('Unexpected scope import: ' + name);
  return { captureWorkspace: () => snapshot, workspaceIsCurrent: () => true, workspaceChangedError: () => Error('WORKSPACE_CHANGED') };
} });

export const workspaceScopeFixtureModules = {
  '../lib/nativeWorkspaceScope': scopeExports,
  '../../lib/nativeWorkspaceScope': scopeExports,
};
export function workspaceViewFixture(kind = 'personal', isOwner = true, guest = false) {
  const selected = guest ? null : kind === 'dealer'
    ? { id: 'dealer:fixture-business', kind, dealerProfileId: 'fixture-business', isOwner, label: 'Work · fixture business' }
    : { id: kind, kind, label: kind === 'provider' ? 'Work · service provider' : 'Personal' };
  const state = { userId: guest ? null : 'fixture-user', profileVerified: !guest, selected, choices: selected
    ? selected.kind === 'personal' ? [selected] : [{ id: 'personal', kind: 'personal' }, selected] : [], generation: 0 };
  return { useWorkspaceStore: Object.assign(selector => selector(state), { getState: () => state }) };
}
