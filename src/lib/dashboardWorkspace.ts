export type WorkspaceProfile = {
    id: string;
    role: string;
    dealerProfile?: { id?: string; companyName?: string; isVerified?: boolean } | null;
    contractorProfile?: unknown;
    dealerStaffMemberships?: Array<{
        role: string;
        dealerProfile: { id: string; companyName: string; isVerified: boolean };
    }>;
};

export type DashboardWorkspace = { id: string; label: string; href: string };
const STORAGE_KEY = 'carmazium-workspace-v1';

export function availableWorkspaces(profile: WorkspaceProfile): DashboardWorkspace[] {
    const choices: DashboardWorkspace[] = [
        { id: 'personal', label: 'Personal · buying & selling', href: '/dashboard/user' },
    ];
    if (profile.role === 'ADMIN') return [];
    if (profile.dealerProfile?.id && profile.role === 'DEALER') {
        choices.push({
            id: 'dealer:' + profile.dealerProfile.id,
            label: 'Work · ' + (profile.dealerProfile.companyName || 'My business'),
            href: '/dashboard/dealer',
        });
    }
    if (profile.role === 'DEALER' && !profile.dealerProfile?.id) choices.push({
        id: 'dealer', label: 'Work · my business', href: '/dashboard/dealer',
    });
    for (const member of profile.dealerStaffMemberships || []) {
        const id = 'dealer:' + member.dealerProfile.id;
        if (!choices.some(choice => choice.id === id)) choices.push({
            id,
            label: 'Work · ' + member.dealerProfile.companyName,
            href: '/dashboard/dealer',
        });
    }
    if (profile.role === 'CONTRACTOR') choices.push({
        id: 'provider', label: 'Work · service provider', href: '/dashboard/service',
    });
    return choices;
}

export function readWorkspaceSelection(): { userId: string; id: string } | null {
    if (typeof window === 'undefined') return null;
    try {
        const saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || 'null');
        return saved && typeof saved.userId === 'string' && typeof saved.id === 'string' ? saved : null;
    } catch { return null; }
}

export function selectedWorkspace(profile: WorkspaceProfile): DashboardWorkspace {
    const choices = availableWorkspaces(profile);
    const saved = readWorkspaceSelection();
    const selected = saved?.userId === profile.id ? choices.find(c => c.id === saved.id) : undefined;
    if (selected) return selected;
    // Mixed owner/staff accounts start personally until they choose a business.
    // Existing dedicated dealer/provider accounts keep their familiar home.
    if (!profile.dealerStaffMemberships?.length && ['DEALER', 'CONTRACTOR'].includes(profile.role)) {
        const work = choices.find(c => c.id !== 'personal');
        if (work) return work;
    }
    return choices[0] || { id: 'personal', label: 'Personal', href: '/dashboard/user' };
}

export function rememberWorkspace(profile: WorkspaceProfile, id: string) {
    if (!availableWorkspaces(profile).some(choice => choice.id === id)) return;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId: profile.id, id }));
}

export function chooseWorkspace(profile: WorkspaceProfile, id: string) {
    const choice = availableWorkspaces(profile).find(c => c.id === id);
    if (!choice) return;
    try { rememberWorkspace(profile, id); }
    catch { window.alert('Allow session storage in this browser to switch workspaces safely.'); return; }
    // Reload to discard cached data and pending form state from another workspace.
    window.location.assign(choice.href);
}

export function workspaceRequestHeader(token?: string | null): Record<string, string> {
    if (typeof window === 'undefined') return {};
    const path = window.location.pathname;
    // Personal deep links always stay personal, including saved bookmarks.
    if (/^\/dashboard\/(user|buyer|seller)(\/|$)/.test(path) || path === '/services/jobs') {
        return { 'X-Carmazium-Workspace': 'personal' };
    }
    const choice = readWorkspaceSelection();
    if (!choice || !token) return {};
    try {
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload.sub !== choice.userId) return {};
    } catch { return {}; }
    // Provider scope remains governed by the existing service eligibility rules.
    if (choice.id === 'provider') return {};
    if (choice.id === 'personal' || /^dealer:[a-zA-Z0-9_-]{1,128}$/.test(choice.id)) {
        return { 'X-Carmazium-Workspace': choice.id };
    }
    return {};
}
