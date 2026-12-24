import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { useAuthStore } from '../../store/authStore';
import { purchaseServiceContext, type PurchaseServiceSource, type ServiceCategory } from '../../lib/tradeMarketplace';
import type { NativeMarketplaceEntry } from './NativeMarketplace';

/** Read-only source resolution, scoped to the current account and purchase screen. */
export function usePurchaseService(scopeKey: string, onMarketplace: (entry: NativeMarketplaceEntry) => void, onExisting: (jobId: string) => void) {
    const userId = useAuthStore(state => state.user?.id);
    const current = useRef({ active: true, pending: false }), [busy, setBusy] = useState(false);
    useEffect(() => { const scope = { active: true, pending: false }; current.current = scope; setBusy(false); return () => { scope.active = false; }; }, [userId, scopeKey]);
    async function open(category: ServiceCategory, source: PurchaseServiceSource) {
        const scope = current.current;
        if (!scope.active || scope.pending || !userId) return;
        scope.pending = true; setBusy(true);
        try {
            const value = await purchaseServiceContext(category, source);
            if (!scope.active) return;
            if (value.existingJob) onExisting(value.existingJob.id);
            else onMarketplace({ category, listingId: value.listingId, vehicleRegistration: value.vehicleRegistration,
                vehicleDetails: value.vehicleDetails, sourceAuctionId: value.sourceAuctionId, sourceOfferId: value.sourceOfferId });
        } catch (e) { if (scope.active) Alert.alert('Could not arrange service', e instanceof Error ? e.message : 'Reopen the purchase and try again.'); }
        finally { scope.pending = false; if (scope.active) setBusy(false); }
    }
    return { open, busy };
}
