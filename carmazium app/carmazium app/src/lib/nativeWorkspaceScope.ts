import { captureWorkspace, workspaceChangedError, workspaceIsCurrent } from '../store/workspaceStore';

/** Capture at screen/dialog creation, before a native picker or confirmation opens. */
export function createNativeWorkspaceScope() {
  const snapshot = captureWorkspace();
  const isCurrent = () => workspaceIsCurrent(snapshot);
  const assertCurrent = () => { if (!isCurrent()) throw workspaceChangedError(); };
  return { snapshot, isCurrent, assertCurrent };
}

type Operation = (...args: any[]) => any;
export function bindNativeWorkspaceOperations<T extends Record<string, Operation>>(
  scope: ReturnType<typeof createNativeWorkspaceScope>, operations: T): T {
  return Object.fromEntries(Object.entries(operations).map(([name, operation]) => [name, (...args: any[]) => {
    scope.assertCurrent();
    const result = operation(...args);
    if (result && typeof result.then === 'function') return result.then((value: unknown) => { scope.assertCurrent(); return value; });
    scope.assertCurrent();
    return result;
  }])) as T;
}

/** Do not show a late success/failure notice over a different account or business. */
export function bindNativeWorkspaceAlert(scope: ReturnType<typeof createNativeWorkspaceScope>,
  alert: typeof import('react-native').Alert): typeof import('react-native').Alert {
  return { ...alert, alert: (...args: Parameters<typeof alert.alert>) => {
    if (scope.isCurrent()) return Reflect.apply(alert.alert, alert, args);
  } };
}
