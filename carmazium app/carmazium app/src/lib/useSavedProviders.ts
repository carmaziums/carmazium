import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../store/authStore';
import { getWorkspaceSnapshot } from './tradeWorkspaceAdapter';
import { useNativeWorkspace } from './useNativeWorkspace';
import { isSavedProviderId, loadSavedProviders, saveProvider, removeSavedProvider } from './tradeMarketplace';

type Snapshot = { generation: number; actorId: string | null; ready: boolean; loading: boolean; ids: Set<string>; pending: Set<string>; uncertain: Set<string>; error: string; version: number };
type Scope = Snapshot & { active: boolean; read: number; workspaceVersion: number };
const initial = (actorId: string | null, workspaceVersion: number, generation = 0): Scope => ({ actorId, workspaceVersion, generation, ready: false, loading: false, ids: new Set(), pending: new Set(), uncertain: new Set(), error: '', version: 0, active: true, read: 0 });
const snapshot = (scope: Scope): Snapshot => ({ ...scope, ids: new Set(scope.ids), pending: new Set(scope.pending), uncertain: new Set(scope.uncertain) });
function verifiedActor() {
    const auth = useAuthStore.getState(), workspace = getWorkspaceSnapshot();
    return auth.authInitialized && auth.isAuthenticated && !auth.isLoading && !auth.authRecovery &&
        isSavedProviderId(auth.user?.id) && workspace.userId === auth.user.id ? auth.user.id : null;
}

/** Personal bookmarks retain the same owner in Personal and Work; transport authority remains separate. */
export function useSavedProviders(signedIn: boolean) {
    const userId = useAuthStore(state => state.user?.id), authenticated = useAuthStore(state => state.isAuthenticated);
    const initialized = useAuthStore(state => state.authInitialized), loading = useAuthStore(state => state.isLoading);
    const recovery = useAuthStore(state => state.authRecovery), workspace = useNativeWorkspace();
    const authLoading = !initialized || loading || !!recovery;
    const actorId = signedIn && !authLoading && authenticated && isSavedProviderId(userId) && workspace.userId === userId ? userId : null;
    const scope = useRef<Scope>(initial(actorId, workspace.version));
    if (scope.current.actorId !== actorId || scope.current.workspaceVersion !== workspace.version) {
        scope.current.active = false; scope.current = initial(actorId, workspace.version, scope.current.generation + 1);
    }
    const [state, setState] = useState<Snapshot>(() => snapshot(scope.current));
    const renderedScope = scope.current;
    const current = () => scope.current === renderedScope && renderedScope.active &&
        verifiedActor() === renderedScope.actorId && getWorkspaceSnapshot().version === renderedScope.workspaceVersion;
    const publish = () => { if (current()) setState(snapshot(renderedScope)); };
    const isCurrent = (id: string) => current() && renderedScope.actorId === id;
    const refresh = useCallback(async () => {
        const target = renderedScope;
        if (!current() || !target.actorId || target.loading || target.pending.size) return;
        const ticket = ++target.read;
        target.loading = true; target.ready = false; target.error = ''; publish();
        try {
            const result = await loadSavedProviders(target.actorId);
            if (!current() || target.read !== ticket) return;
            target.ids = new Set(result.businessIds); target.uncertain.clear(); target.ready = true; target.version++;
        } catch (error) {
            if (current() && target.read === ticket) target.error = error instanceof Error ? error.message : 'Saved providers could not be loaded. Refresh to try again.';
        } finally {
            if (current() && target.read === ticket) { target.loading = false; publish(); }
        }
    }, [renderedScope]);
    useEffect(() => {
        renderedScope.active = true; void refresh();
        return () => { renderedScope.active = false; renderedScope.read++; renderedScope.loading = false; };
    }, [renderedScope, refresh]);
    async function setSaved(businessId: string, desired: boolean, expectedActorId: string) {
        const target = renderedScope;
        if (!current() || target.actorId !== expectedActorId || !target.ready || target.loading ||
            !isSavedProviderId(businessId) || target.pending.has(businessId) || target.uncertain.has(businessId) ||
            target.ids.has(businessId) === desired) return;
        if (desired && target.ids.size >= 500) { target.error = 'You can save up to 500 providers. Remove one before saving another.'; publish(); return; }
        target.pending.add(businessId); target.error = ''; publish();
        try {
            const result = await (desired ? saveProvider : removeSavedProvider)(businessId, expectedActorId);
            if (!current()) return;
            if (result.saved) target.ids.add(businessId); else target.ids.delete(businessId);
            target.version++;
        } catch (error) {
            if (current()) {
                target.uncertain.add(businessId);
                target.error = (error instanceof Error ? error.message + ' ' : '') + 'Refresh saved providers before changing this provider again.';
            }
        } finally { target.pending.delete(businessId); publish(); }
    }
    const visible = state.actorId === actorId && state.generation === renderedScope.generation ? state : snapshot(renderedScope);
    return { ...visible, authLoading, actorId, refresh, setSaved, isCurrent };
}
export type SavedProvidersController = ReturnType<typeof useSavedProviders>;
