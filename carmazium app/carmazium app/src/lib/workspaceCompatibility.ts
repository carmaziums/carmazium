import { workspaceChangedError, workspaceIsCurrent, type WorkspaceSnapshot } from '../store/workspaceStore';

let probe: { token: string; generation: number; at: number; ready: Promise<void> } | null = null;

/** Confirm the actual deployed API understands the scope before sending a scoped action. */
export async function ensureNativeWorkspaceSupport(apiUrl: string, token: string, snapshot: WorkspaceSnapshot, signal: AbortSignal): Promise<void> {
  if (!snapshot.header) return;
  if (probe?.token === token && probe.generation === snapshot.generation && Date.now() - probe.at < 30_000) {
    await probe.ready;
    if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
    return;
  }
  const ready = (async () => {
    const response = await fetch(`${apiUrl}/dealers/workspace-context`, {
      headers: { Authorization: `Bearer ${token}`, 'X-Carmazium-Workspace': snapshot.header! }, signal,
    });
    if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
    if (!response.ok) {
      if (response.status === 401) throw Object.assign(new Error('Please sign in again to open this workspace.'), { code: 'WORKSPACE_SESSION_EXPIRED' });
      if (response.status === 403) throw new Error('This workplace is no longer available. Choose Personal or refresh your workspaces.');
      throw new Error('Personal/Work is temporarily unavailable. Please retry shortly.');
    }
    const body = await response.json();
    if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
    if (body.data?.version !== 1 || body.data?.workspace !== snapshot.header) {
      throw new Error('The selected workspace could not be confirmed. Refresh before continuing.');
    }
  })();
  const current = { token, generation: snapshot.generation, at: Date.now(), ready };
  probe = current;
  try { await ready; } catch (error) { if (probe === current) probe = null; throw error; }
}

export function clearWorkspaceCompatibilityCache() { probe = null; }
