import React from 'react';
import { Button } from '../Button';
import { marketplaceExperienceEnabled } from '../../lib/tradeMarketplace';
import { usePurchaseService } from './usePurchaseService';

type Props = { offerId: string; listingId?: string; status: string; listingStatus?: string; navigation?: { navigate: (screen: string, params: any) => void } };
/** Independent provider booking; seller-arranged delivery remains a separate existing option. */
export function AcceptedOfferTransport(props: Props) {
    if (!marketplaceExperienceEnabled || !props.navigation || props.status !== 'ACCEPTED'
        || !props.listingId || !['OFFER_ACCEPTED', 'SOLD'].includes(props.listingStatus ?? '')) return null;
    return <OfferTransportAction key={JSON.stringify([props.offerId, props.listingId, props.listingStatus])} {...props} />;
}
function OfferTransportAction({ offerId, listingId, navigation }: Props) {
    const action = usePurchaseService('offer:' + offerId + ':' + listingId,
        entry => navigation!.navigate('Services', { marketplace: entry }),
        jobId => navigation!.navigate('CustomerServiceJobDetail', { jobId }));
    return <Button label="Find transport providers" variant="outline" fullWidth loading={action.busy}
        accessibilityHint="Compare independent providers for this purchased vehicle"
        onPress={() => { void action.open('delivery', { sourceOfferId: offerId, listingId }); }} />;
}
