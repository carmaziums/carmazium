/** In-memory, account-bound selection. Restart/sign-out requires a fresh profile. */
export type WorkspaceChoice = { id: string; label: string };
export type WorkspaceProfile = { id: string; role: string; dealerProfile?: { id?: string; companyName?: string } | null; dealerStaffMemberships?: unknown[] };
type Snapshot = { version: number; userId: string | null; selected: string | null; choices: WorkspaceChoice[] };
let state: Snapshot = { version: 0, userId: null, selected: null, choices: [] };
let profileVerified = false;
const listeners = new Set<() => void>();
/** Pause every private request and invalidate in-flight work until fresh hydration. */
export function suspendWorkspace() { profileVerified = false; publish({ ...state }); }
export function assertWorkspaceReady() { if (!profileVerified) throw Error('AUTH_RECOVERY_REQUIRED'); }
export const getWorkspaceSnapshot = () => state;
export const subscribeWorkspace = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
function publish(next: Omit<Snapshot, 'version'>) {
    state = { ...next, version: state.version + 1 };
    for (const listener of listeners) listener();
}
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
export function hydrateWorkspaceProfile(profile: WorkspaceProfile) {
    if (!id(profile.id)) throw Error('The account profile could not be verified.');
    const choices: WorkspaceChoice[] = [];
    if (profile.role !== 'ADMIN') {
        choices.push({ id: 'personal', label: 'Personal — buying & selling' });
        if (profile.role === 'DEALER' && id(profile.dealerProfile?.id))
            choices.push({ id: 'dealer:' + profile.dealerProfile.id, label: 'Work — ' + (profile.dealerProfile.companyName || 'My business') });
        if (profile.role === 'CONTRACTOR') choices.push({ id: 'provider', label: 'Work — service provider' });
        for (const raw of profile.dealerStaffMemberships || []) {
            const member = raw as { dealerProfile?: { id?: unknown; companyName?: unknown } };
            if (!id(member?.dealerProfile?.id) || typeof member.dealerProfile.companyName !== 'string') continue;
            const key = 'dealer:' + member.dealerProfile.id;
            if (!choices.some(c => c.id === key)) choices.push({ id: key, label: 'Work — ' + member.dealerProfile.companyName });
        }
    }
    const previous = state.userId === profile.id ? state.selected : null;
    const selected = !choices.length ? null : previous && choices.some(c => c.id === previous) ? previous
        : profile.dealerStaffMemberships?.length ? 'personal'
        : choices.find(c => c.id.startsWith('dealer:') || c.id === 'provider')?.id ?? null;
    profileVerified = true;
    if (state.userId === profile.id && state.selected === selected && JSON.stringify(state.choices) === JSON.stringify(choices)) return;
    publish({ userId: profile.id, selected, choices });
}
export function clearWorkspace() { profileVerified = false; publish({ userId: null, selected: null, choices: [] }); }
export function selectWorkspace(userId: string, choiceId: string) {
    assertWorkspaceReady();
    if (state.userId !== userId || !state.choices.some(c => c.id === choiceId)) throw Error('Choose an available account.');
    if (state.selected !== choiceId) publish({ ...state, selected: choiceId });
}
export function selectPreviewWorkspace(role: 'buyer' | 'seller' | 'dealer') {
    if (!state.userId) return;
    const choices = state.choices.filter(c => c.id.startsWith('dealer:'));
    if (role === 'dealer') {
        if (state.selected?.startsWith('dealer:')) return;
        if (choices.length === 1) selectWorkspace(state.userId, choices[0].id);
        else if (choices.length > 1) throw Error('Choose the business from your account menu.');
    } else if (state.choices.some(c => c.id === 'personal')) selectWorkspace(state.userId, 'personal');
}
export function assertWorkspaceVersion(version: number) {
    if (state.version !== version) throw Error('WORKSPACE_CHANGED');
}
export function workspaceHeaders(token: string | null | undefined, snapshot = state): Record<string, string> {
    if (!snapshot.userId || !snapshot.selected || !token) return {};
    try {
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload.sub !== snapshot.userId) throw Error('mismatch');
    } catch { throw Error('WORKSPACE_CHANGED'); }
    if (snapshot.selected === 'provider') return {};
    return { 'X-Carmazium-Workspace': snapshot.selected };
}
