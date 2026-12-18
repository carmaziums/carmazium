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

export function workspaceAuthModules(compile) {
  const model = compile('lib/nativeWorkspace.ts', {});
  const workspace = compile('store/workspaceStore.ts', {
    zustand: { create: createMutableStore }, '../lib/nativeWorkspace': model,
  });
  return {
    './workspaceStore': workspace,
    '../lib/dealerAccessApi': { clearDealerAccessCache() {} },
    '../lib/workspaceCompatibility': { clearWorkspaceCompatibilityCache() {} },
  };
}
