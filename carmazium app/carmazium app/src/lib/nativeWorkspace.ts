/** Workspace selection is a request scope, never a change to the account role. */
export interface WorkspaceProfile {
  id: string;
  role: string;
  dealerProfile?: { id?: string; companyName?: string; isVerified?: boolean } | null;
  dealerStaffMemberships?: Array<{
    role: string;
    isActive?: boolean;
    dealerProfile: { id: string; companyName?: string; isVerified?: boolean };
  }>;
}

export interface NativeWorkspace {
  id: string;
  kind: 'personal' | 'dealer' | 'provider';
  label: string;
  dealerProfileId?: string;
  isOwner?: boolean;
  membershipRole?: string;
  isVerified?: boolean;
}

const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

/** Mirror the website's choices using only the authenticated profile response. */
export function availableNativeWorkspaces(profile: WorkspaceProfile): NativeWorkspace[] {
  const role = typeof profile.role === 'string' ? profile.role.toUpperCase() : '';
  if (role === 'ADMIN' || !validId(profile.id)) return [];
  const choices: NativeWorkspace[] = [
    { id: 'personal', kind: 'personal', label: 'Personal · buying & selling' },
  ];
  if (role === 'DEALER') {
    const id = profile.dealerProfile?.id;
    if (validId(id)) choices.push({
      id: `dealer:${id}`, kind: 'dealer', dealerProfileId: id, isOwner: true,
      isVerified: profile.dealerProfile?.isVerified === true,
      label: `Work · ${profile.dealerProfile?.companyName?.trim() || 'My business'}`,
    });
    else if (!id) choices.push({ id: 'dealer', kind: 'dealer', isOwner: true, label: 'Work · my business' });
  }
  for (const member of profile.dealerStaffMemberships ?? []) {
    const id = member?.dealerProfile?.id;
    if (member?.isActive === false || !validId(id)) continue;
    if (!['ADMIN', 'SALES_AGENT', 'FINANCE_MANAGER'].includes(member.role)) continue;
    if (!choices.some(choice => choice.id === `dealer:${id}`)) choices.push({
      id: `dealer:${id}`, kind: 'dealer', dealerProfileId: id, isOwner: false,
      membershipRole: member.role, isVerified: member.dealerProfile.isVerified === true,
      label: `Work · ${member.dealerProfile.companyName?.trim() || 'Your workplace'}`,
    });
  }
  if (role === 'CONTRACTOR') choices.push({ id: 'provider', kind: 'provider', label: 'Work · service provider' });
  return choices;
}

export function defaultNativeWorkspace(profile: WorkspaceProfile, choices: NativeWorkspace[]): NativeWorkspace | null {
  // Mixed owner/employee accounts begin personally, just like the website.
  const hasEmployment = (profile.dealerStaffMemberships ?? []).some(member => member?.isActive !== false
    && validId(member?.dealerProfile?.id) && ['ADMIN', 'SALES_AGENT', 'FINANCE_MANAGER'].includes(member.role));
  if (!hasEmployment && ['DEALER', 'CONTRACTOR'].includes(profile.role.toUpperCase())) {
    return choices.find(choice => choice.kind !== 'personal') ?? choices[0] ?? null;
  }
  return choices[0] ?? null;
}

/** Tour content follows the selected view; this never changes authorisation. */
export function nativeWorkspaceTourRole(accountRole: string, workspace: NativeWorkspace | null): string {
  if (accountRole === 'admin') return accountRole;
  if (workspace?.kind === 'dealer') return 'dealer';
  if (workspace?.kind === 'provider') return 'contractor';
  if (workspace?.kind === 'personal' && ['dealer', 'contractor'].includes(accountRole)) return 'buyer';
  return accountRole;
}

/** Account-owned provider/setup views must not fall back to a staff membership. */
export function nativeWorkspaceHeader(workspace: NativeWorkspace | null): string | null {
  if (workspace?.kind === 'personal' || workspace?.kind === 'provider'
    || (workspace?.kind === 'dealer' && workspace.id === 'dealer' && workspace.isOwner)) return 'personal';
  if (workspace?.kind === 'dealer' && validId(workspace.dealerProfileId)
    && workspace.id === `dealer:${workspace.dealerProfileId}`) return workspace.id;
  return null;
}
