/** Verify server selection support before sending any scoped operation. */
export async function ensureNativeWorkspace(baseUrl: string, token: string, workspace: string, signal: AbortSignal) {
  const response = await fetch(baseUrl + '/dealers/workspace-context', {
    headers: { Authorization: 'Bearer ' + token, 'X-Carmazium-Workspace': workspace }, signal,
  });
  if (response.status === 401) throw Error('WORKSPACE_SESSION_EXPIRED');
  if (!response.ok) throw Error(response.status === 403
    ? 'This business is no longer available. Choose another account.'
    : 'Could not confirm the selected account. Please try again.');
  const result = await response.json();
  if (result?.success === false || result?.data?.version !== 1 || result?.data?.workspace !== workspace)
    throw Error('The server could not confirm the selected account. Please try again later.');
}
