/** One connection belongs to one authenticated account and selected workspace. */
export function createChatSocketScope(userId: string, workspace: string | undefined, isCurrent: () => boolean) {
    let active = true;
    let confirmed = !workspace; // Old servers remain compatible only for unscoped accounts.
    const current = () => active && isCurrent();
    return {
        current,
        ready: () => current() && confirmed,
        auth(token: string | null) {
            if (!current() || !token) throw Error('CHAT_SCOPE_CHANGED');
            let payload: { sub?: string; exp?: number };
            try { payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); }
            catch { throw Error('CHAT_SCOPE_CHANGED'); }
            if (payload.sub !== userId || (payload.exp != null && payload.exp * 1000 <= Date.now())) throw Error('CHAT_SCOPE_CHANGED');
            confirmed = !workspace;
            return { token, ...(workspace ? { workspace, workspaceVersion: 1 } : {}) };
        },
        confirm(data: { version?: number; userId?: string; workspace?: unknown }) {
            if (!current() || data?.version !== 1 || data.userId !== userId || data.workspace !== (workspace ?? null)) return false;
            confirmed = true;
            return true;
        },
        close() { active = false; confirmed = false; },
    };
}

/** Refuse scoped connections to an API that does not advertise chat isolation. */
export async function confirmChatWorkspace(baseUrl: string, token: string, userId: string, workspace: string | undefined, signal: AbortSignal) {
    if (!workspace) return;
    const response = await fetch(baseUrl + '/chat/workspace-context', {
        headers: { Authorization: 'Bearer ' + token, 'X-Carmazium-Workspace': workspace }, signal, cache: 'no-store',
    });
    if (!response.ok) throw Error('CHAT_WORKSPACE_UNAVAILABLE');
    const body = await response.json();
    if (body?.data?.version !== 1 || body.data.userId !== userId || body.data.workspace !== workspace)
        throw Error('CHAT_WORKSPACE_UNAVAILABLE');
}
