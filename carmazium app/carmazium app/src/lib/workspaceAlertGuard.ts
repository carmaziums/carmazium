import { Alert } from 'react-native';
import { captureWorkspace, useWorkspaceStore, workspaceIsCurrent } from '../store/workspaceStore';

let uninstall: (() => void) | null = null;

/** Native dialogs can outlive a navigator remount. Their actions retain the
 * account/workspace in which the dialog was shown. Cleanup onDismiss still runs
 * when a stale button is suppressed so awaiting confirmations can be cancelled. */
export function installWorkspaceAlertGuard(): () => void {
  if (uninstall) return uninstall;
  const original = Alert.alert;
  const pending = new Set<() => void>();
  const unsubscribe = useWorkspaceStore.subscribe(() => { for (const cancelIfStale of [...pending]) cancelIfStale(); });
  const guarded: typeof Alert.alert = function (this: typeof Alert, title, message, buttons, options) {
    const snapshot = captureWorkspace();
    let dismissed = false;
    const cancelIfStale = () => { if (!workspaceIsCurrent(snapshot)) onDismiss(); };
    const onDismiss = () => {
      pending.delete(cancelIfStale);
      if (!dismissed) { dismissed = true; options?.onDismiss?.(); }
    };
    // Resolve awaiting confirmations as cancellation immediately on a scope
    // change, even if the operating system keeps the old dialog visible.
    if (options?.onDismiss) pending.add(cancelIfStale);
    const guardedButtons = buttons?.map(button => ({ ...button, onPress: button.onPress ? (...args: unknown[]) => {
      if (workspaceIsCurrent(snapshot)) { pending.delete(cancelIfStale); return Reflect.apply(button.onPress!, button, args); }
      onDismiss();
    } : undefined }));
    return original.call(this, title, message, guardedButtons, options ? { ...options, onDismiss } : options);
  };
  Alert.alert = guarded;
  uninstall = () => {
    if (Alert.alert === guarded) Alert.alert = original;
    unsubscribe();
    for (const cancelIfStale of pending) cancelIfStale();
    pending.clear();
    uninstall = null;
  };
  return uninstall;
}
