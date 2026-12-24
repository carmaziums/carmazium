import { apiClient } from './apiClient';
import { captureWorkspace, workspaceChangedError, workspaceIsCurrent } from '../store/workspaceStore';

export type DealerPermission =
  | 'VIEW_TRADE'
  | 'PLACE_BID'
  | 'PAY_AUCTION_FEE'
  | 'PAY_LISTING_FEE'
  | 'MANAGE_CRM'
  | 'MANAGE_OFFERS'
  | 'VIEW_INVENTORY'
  | 'MANAGE_INVENTORY'
  | 'VIEW_PURCHASES'
  | 'VIEW_ANALYTICS'
  | 'MANAGE_TEAM'
  | 'MANAGE_KYC';

export type DealerBusinessRole = 'OWNER' | 'ADMIN' | 'SALES_AGENT' | 'FINANCE_MANAGER';

export interface DealerAccess {
  ownerUserId: string;
  dealerProfileId: string;
  isOwner: boolean;
  role: DealerBusinessRole;
  isVerified: boolean;
  permissions: DealerPermission[];
}

let cachedAccess: DealerAccess | null = null;
let cachedAt = 0;
let cachedGeneration = -1;
const CACHE_MS = 30_000;

export async function getDealerAccess(force = false): Promise<DealerAccess> {
  const snapshot = captureWorkspace();
  if (!force && cachedAccess && cachedGeneration === snapshot.generation && Date.now() - cachedAt < CACHE_MS) {
    return cachedAccess;
  }

  const response = await apiClient<{ success: boolean; data: DealerAccess }>('/dealers/access');
  if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
  if (!response.success || !response.data || !Array.isArray(response.data.permissions)) throw new Error('Dealership permissions could not be verified.');
  if (snapshot.header?.startsWith('dealer:') && response.data.dealerProfileId !== snapshot.header.slice('dealer:'.length)) {
    throw new Error('The selected workplace could not be confirmed. Please refresh your workspaces.');
  }
  cachedAccess = response.data;
  cachedAt = Date.now();
  cachedGeneration = snapshot.generation;
  return response.data;
}

export function clearDealerAccessCache() {
  cachedAccess = null;
  cachedAt = 0;
  cachedGeneration = -1;
}
