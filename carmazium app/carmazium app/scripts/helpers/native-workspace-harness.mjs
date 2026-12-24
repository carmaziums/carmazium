// Auth regressions keep a stable state reference. Model the real Zustand
// subscriptions as well, so profile hydration exercises the workspace bridge.
export function createMutableStore(factory) {
  let state;
  const listeners = new Set();
  const setState = update => {
    const previous = { ...state };
    Object.assign(state, typeof update === 'function' ? update(state) : update);
    for (const listener of listeners) listener(state, previous);
  };
  const store = Object.assign(selector => selector ? selector(state) : state, {
    getState: () => state,
    setState,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  });
  state = factory(setState, store.getState);
  return store;
}

import { create } from 'zustand';
import { decode } from 'base64-arraybuffer';

export function workspaceAuthModules(compile) {
  const model = compile('lib/nativeWorkspace.ts', {});
  // Use actual Zustand snapshot identity for the canonical adapter, not the
  // mutable auth fixture (which would conceal changed workspace generations).
  const workspace = compile('store/workspaceStore.ts', {
    zustand: { create }, '../lib/nativeWorkspace': model,
  });
  const adapter = compile('lib/tradeWorkspaceAdapter.ts', {
    'base64-arraybuffer': { decode }, '../store/workspaceStore': workspace, './nativeWorkspace': model,
  });
  return {
    './workspaceStore': workspace,
    '../lib/tradeWorkspaceAdapter': adapter,
    '../lib/dealerAccessApi': { clearDealerAccessCache() {} },
    '../lib/workspaceCompatibility': { clearWorkspaceCompatibilityCache() {} },
  };
}
