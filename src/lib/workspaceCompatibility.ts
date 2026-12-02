import { fetchWithRetry } from './fetchWithRetry';
const probes = new Map<string, { at: number; ready: Promise<void> }>();
/** Refuse cross-workspace reads/writes while an older API is rolling out.
 * The server still authorizes each actual action; this is compatibility only. */
export async function ensureWorkspaceSupport(apiUrl: string, token: string, workspace: string, signal?: AbortSignal | null) {
    const key = token + ':' + workspace;
    const cached = probes.get(key);
    if (cached && Date.now() - cached.at < 30_000) return cached.ready;
    const ready = (async () => {
        const response = await fetchWithRetry(apiUrl + '/dealers/workspace-context', {
            headers: { Authorization: 'Bearer ' + token, 'X-Carmazium-Workspace': workspace },
            credentials: 'include', cache: 'no-store', signal: signal ?? undefined,
        }, { timeoutMs: 10000, retries: 0 });
        if (!response.ok) {
            if (response.status === 401) throw new Error('Please sign in again to open this workspace.');
            if (response.status === 403) throw new Error('This work account is no longer available. Choose Personal or another authorised business.');
            throw new Error('Personal/Work is temporarily unavailable. Please retry shortly.');
        }
        const body = await response.json();
        if (body.data?.version !== 1 || body.data?.workspace !== workspace) {
            throw new Error('The selected workspace could not be confirmed. Refresh before continuing.');
        }
    })();
    probes.clear();
    probes.set(key, { at: Date.now(), ready });
    try { await ready; } catch (error) { probes.delete(key); throw error; }
}
