/** TradeXchange compatibility view over the single canonical Personal/Work store.
 * No second account-selection state is maintained here.
 */
import { decode } from 'base64-arraybuffer';
import { useWorkspaceStore, workspaceChangedError } from '../store/workspaceStore';
import { nativeWorkspaceHeader, type WorkspaceProfile, type NativeWorkspace } from './nativeWorkspace';

type LegacySnapshot = Readonly<{
  version: number;
  userId: string | null;
  selected: string | null;
  choices: readonly NativeWorkspace[];
}>;
let previousState: ReturnType<typeof useWorkspaceStore.getState> | undefined;
let previousSnapshot: LegacySnapshot | undefined;

/** Stable identity for useSyncExternalStore; hidden while revalidating the account. */
export function getWorkspaceSnapshot(): LegacySnapshot {
  const state = useWorkspaceStore.getState();
  if (state === previousState && previousSnapshot) return previousSnapshot;
  previousState = state;
  previousSnapshot = Object.freeze({
    version: state.generation,
    userId: state.profileVerified ? state.userId : null,
    selected: state.profileVerified ? state.selected?.id ?? null : null,
    choices: Object.freeze(state.profileVerified ? state.choices.slice() : []),
  });
  return previousSnapshot;
}
export const subscribeWorkspace = (listener: () => void) => useWorkspaceStore.subscribe(listener);
export function suspendWorkspace() { useWorkspaceStore.getState().suspend(); }
export function clearWorkspace() { useWorkspaceStore.getState().reset(); }
export function assertWorkspaceVersion(version: number) {
  if (useWorkspaceStore.getState().generation !== version) throw workspaceChangedError();
}
export function assertWorkspaceReady() {
  if (!useWorkspaceStore.getState().profileVerified) throw new Error('AUTH_RECOVERY_REQUIRED');
}
export function hydrateWorkspaceProfile(profile: WorkspaceProfile) {
  if (typeof profile.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(profile.id))
    throw new Error('The account profile could not be verified.');
  useWorkspaceStore.getState().reconcileProfile(profile);
}
export function selectWorkspace(userId: string, id: string) {
  assertWorkspaceReady();
  const state = useWorkspaceStore.getState();
  if (state.userId !== userId || !state.selectWorkspace(id)) throw new Error('Choose an available account.');
}
export function selectPreviewWorkspace(role: 'buyer' | 'seller' | 'dealer') {
  assertWorkspaceReady();
  const state = useWorkspaceStore.getState();
  if (!state.userId) return;
  if (role === 'dealer') {
    if (state.selected?.kind === 'dealer') return;
    const choices = state.choices.filter(choice => choice.kind === 'dealer');
    if (choices.length > 1) throw new Error('Choose the business from your account menu.');
    if (choices.length === 1) selectWorkspace(state.userId, choices[0].id);
  } else if (state.choices.some(choice => choice.id === 'personal')) selectWorkspace(state.userId, 'personal');
}
function tokenSubject(token: string): string | null {
  try {
    const segment = token.split('.')[1];
    if (!segment || segment.length > 32768) return null;
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = new Uint8Array(decode(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    const payload = JSON.parse(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch { return null; }
}
/** Same verified canonical header as HTTP; no provider fallback to a staff business. */
export function workspaceHeaders(token: string | null | undefined, snapshot = getWorkspaceSnapshot()): Record<string, string> {
  assertWorkspaceVersion(snapshot.version);
  const state = useWorkspaceStore.getState();
  if (!state.userId && !token) return {};
  assertWorkspaceReady();
  if (!token || tokenSubject(token) !== state.userId || snapshot.userId !== state.userId
      || snapshot.selected !== (state.selected?.id ?? null)) throw workspaceChangedError();
  const header = nativeWorkspaceHeader(state.selected);
  return header ? { 'X-Carmazium-Workspace': header } : {};
}
