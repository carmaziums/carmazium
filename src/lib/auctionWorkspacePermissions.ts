import { selectedWorkspace, type WorkspaceProfile } from './dashboardWorkspace';
import type { DealerAccess } from './dealerAccess';

/** UI capabilities mirror the selected business, never the primary role alone.
 * All trading and seller mutations remain independently authorised by the API. */
export function auctionWorkspacePermissions(profile: WorkspaceProfile | null, access: DealerAccess | null) {
    const workspace = profile ? selectedWorkspace(profile) : null;
    const isDealerWorkspace = !!workspace?.id.startsWith('dealer:');
    const matchingAccess = isDealerWorkspace && access?.dealerProfileId === workspace!.id.slice(7) ? access : null;
    return {
        isDealerWorkspace,
        businessUserId: matchingAccess?.ownerUserId ?? profile?.id,
        canPlaceBid: !!matchingAccess?.isVerified && matchingAccess.permissions.includes('PLACE_BID'),
        canPayAuctionFee: !!matchingAccess?.isVerified && matchingAccess.permissions.includes('PAY_AUCTION_FEE'),
        canManageDealerInventory: !!matchingAccess?.permissions.includes('MANAGE_INVENTORY'),
    };
}
