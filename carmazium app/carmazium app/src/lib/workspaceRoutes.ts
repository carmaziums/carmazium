import type { NativeWorkspace } from './nativeWorkspace';

export function workspaceRouteRequirement(route: string, selected: NativeWorkspace | null, hasOwnedWork: boolean): 'personal' | 'work' | 'owner' | null {
  if (['UnifiedDashboard', 'BuyerDashboard', 'SellerDashboard'].includes(route)
    && selected && selected.kind !== 'personal') return 'personal';
  if (['PartnerDashboard', 'DealerOnboarding', 'DealerKYC'].includes(route)) {
    if (selected?.kind === 'dealer' && !selected.isOwner) return 'owner';
    if (selected?.kind === 'personal' && hasOwnedWork) return 'work';
    return null; // A staff member can explicitly set up their own business from Personal.
  }
  if ((route.startsWith('Dealer') || route.startsWith('Provider')) && selected?.kind === 'personal') return 'work';
  return null;
}
