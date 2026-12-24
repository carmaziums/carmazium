import React, { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuthStore } from '../../store/authStore';
import { useNativeWorkspace } from '../../lib/useNativeWorkspace';
import { getPartnerProfile } from '../../lib/servicesApi';
import { assertPricingScope, ownerPricingContext } from '../../lib/providerPricingApi';
import { marketplacePreparationEnabled } from '../../lib/tradeMarketplace';
import { MarketButton } from '../marketplace/MarketplaceFields';

/** Entry visibility is verified independently; the destination repeats all authorization checks. */
export function ProviderPricingEntry({ onOpen }: { onOpen: () => void }) {
    const userId = useAuthStore(state => state.user?.id), workspace = useNativeWorkspace();
    const [verified, setVerified] = useState('');
    const key = userId && workspace.userId === userId && workspace.selected ? userId + ':' + workspace.selected + ':' + workspace.version : '';
    useFocusEffect(useCallback(() => {
        let active = true; setVerified('');
        if (!marketplacePreparationEnabled || !key || !userId || !workspace.selected || workspace.selected === 'personal') return () => { active = false; };
        const scope = { userId, selected: workspace.selected, version: workspace.version };
        void getPartnerProfile().then(profile => { assertPricingScope(scope); if (active && ownerPricingContext(profile, scope)) setVerified(key); }).catch(() => { if (active) setVerified(''); });
        return () => { active = false; };
    }, [key, userId, workspace.selected, workspace.version]));
    return key && verified === key ? <MarketButton label="Service prices" outline onPress={onOpen}/> : null;
}
