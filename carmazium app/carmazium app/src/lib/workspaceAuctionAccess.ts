import type { NativeWorkspace } from './nativeWorkspace';
import type { DealerAccess } from './dealerAccessApi';

/** Personal intent never inherits the owner's dealer verification or permissions. */
export function workspaceAuctionAccess(workspace: NativeWorkspace | null, access: DealerAccess | null,
  currentUserId?: string, sellerId?: string | null) {
  const dealerWorkspace = workspace?.kind === 'dealer';
  const confirmedAccess = dealerWorkspace && access && workspace.dealerProfileId
    && access.dealerProfileId === workspace.dealerProfileId ? access : null;
  const businessUserId = dealerWorkspace ? confirmedAccess?.ownerUserId : currentUserId;
  const canPlaceBid = !!confirmedAccess?.permissions.includes('PLACE_BID');
  const canPayAuctionFee = !!confirmedAccess?.permissions.includes('PAY_AUCTION_FEE');
  const canManageDealerInventory = !!confirmedAccess?.permissions.includes('MANAGE_INVENTORY');
  const isDealerVerified = confirmedAccess?.isVerified === true;
  const isBusinessSeller = !!businessUserId && sellerId === businessUserId;
  const canManageSellerAuction = isBusinessSeller && (!dealerWorkspace || canManageDealerInventory);
  return { dealerWorkspace, businessUserId, canPlaceBid, canPayAuctionFee, canManageDealerInventory,
    isDealerVerified, isBusinessSeller, canManageSellerAuction };
}
