import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { isSavedProviderId, type ProviderOffering } from '../../lib/tradeMarketplace';
import type { SavedProvidersController } from '../../lib/useSavedProviders';
import { MarketButton, MarketError, marketStyles as s } from './MarketplaceFields';

export function NativeProviderSave({ provider, saved, onSignIn, showRefresh = false }: {
    provider: ProviderOffering; saved: SavedProvidersController; onSignIn: () => void; showRefresh?: boolean;
}) {
    if (saved.authLoading || !isSavedProviderId(provider.businessId)) return null;
    if (!saved.actorId) return <MarketButton label="Sign in to save provider" outline onPress={onSignIn}/>;
    const selected = saved.ids.has(provider.businessId), pending = saved.pending.has(provider.businessId), uncertain = saved.uncertain.has(provider.businessId);
    return <View style={{ gap: 8 }}>
        <MarketButton label={pending ? 'Updating saved provider…' : uncertain ? 'Refresh to confirm saved state' : selected ? 'Saved provider · Remove' : 'Save provider'} outline
            accessibilityLabel={pending ? 'Updating saved state for ' + provider.businessName : uncertain ? 'Refresh to confirm saved state for ' + provider.businessName : (selected ? 'Remove ' : 'Save ') + provider.businessName + (selected ? ' from saved providers' : ' for your account')}
            disabled={!saved.ready || saved.loading || pending || uncertain}
            onPress={() => void saved.setSaved(provider.businessId, !selected, saved.actorId!)}/>
        <Text style={s.body}>Saved for your account. This is not shared with your business.</Text>
        {showRefresh && <><MarketError message={saved.error}/><MarketButton label="Refresh saved providers" outline disabled={saved.loading || saved.pending.size > 0} onPress={() => void saved.refresh()}/></>}
    </View>;
}
export function NativeSavedControls({ saved, savedOnly, onToggle, onSignIn, visibleProviders }: {
    saved: SavedProvidersController; savedOnly: boolean; onToggle: () => void; onSignIn: () => void; visibleProviders: ProviderOffering[];
}) {
    return <View style={s.card}>
        <Text accessibilityRole="header" style={s.title}>Saved providers</Text>
        <Text style={s.body}>Saved for your account in Personal and Work. This is not shared with your business. Unavailable providers remain saved but do not appear in searches.</Text>
        {saved.actorId ? <>
            <MarketButton label={savedOnly ? 'Show all providers' : 'Show saved providers'} outline disabled={!saved.ready || saved.loading} onPress={onToggle}/>
            <MarketButton label="Refresh saved providers" outline disabled={saved.loading || saved.pending.size > 0} onPress={() => void saved.refresh()}/>
        </> : !saved.authLoading && <MarketButton label="Sign in to use saved providers" outline onPress={onSignIn}/>}
        <MarketError message={saved.error}/>
        <NativeSavedManager key={saved.generation} saved={saved} visibleProviders={visibleProviders}/>
    </View>;
}
export function NativeSavedManager({ saved, visibleProviders }: { saved: SavedProvidersController; visibleProviders: ProviderOffering[] }) {
    const [expanded, setExpanded] = useState(false), [requestedPage, setPage] = useState(0);
    if (!saved.actorId || !saved.ready) return null;
    const ids = [...saved.ids], size = 20, pages = Math.max(1, Math.ceil(ids.length / size)), page = Math.min(requestedPage, pages - 1);
    const names = new Map(visibleProviders.map(provider => [provider.businessId, provider.businessName]));
    return <View style={{ gap: 12 }}>
        <MarketButton label={(expanded ? 'Hide' : 'Manage') + ' saved providers (' + ids.length + ')'} outline onPress={() => setExpanded(value => !value)}/>
        {expanded && <>
            <Text style={s.body}>These entries belong to your account. Removing one does not change any booking.</Text>
            {!ids.length && <Text style={s.body}>You have no saved providers.</Text>}
            {ids.slice(page * size, (page + 1) * size).map((id, index) => {
                const name = names.get(id), number = page * size + index + 1;
                return <View key={id} style={{ gap: 8 }}>
                    <Text style={[s.body, { fontWeight: '700' }]}>{name || 'Saved provider ' + number}</Text>
                    {!name && <Text style={s.body}>Details are not shown in the current results.</Text>}
                    <MarketButton label={saved.pending.has(id) ? 'Removing…' : saved.uncertain.has(id) ? 'Refresh to confirm' : 'Remove'} outline
                        accessibilityLabel={(saved.pending.has(id) ? 'Removing ' : saved.uncertain.has(id) ? 'Refresh to confirm saved state for ' : 'Remove ') + (name || 'saved provider ' + number)}
                        disabled={saved.loading || saved.pending.has(id) || saved.uncertain.has(id)}
                        onPress={() => void saved.setSaved(id, false, saved.actorId!)}/>
                </View>;
            })}
            {pages > 1 && <View style={{ gap: 8 }}>
                <Text style={s.body}>Page {page + 1} of {pages}</Text>
                <MarketButton label="Previous saved entries" outline disabled={page === 0} onPress={() => setPage(page - 1)}/>
                <MarketButton label="Next saved entries" outline disabled={page + 1 >= pages} onPress={() => setPage(page + 1)}/>
            </View>}
        </>}
    </View>;
}
