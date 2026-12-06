import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import * as Location from 'expo-location';
import { useLocation } from '../../context/LocationContext';
import { discoveryOrder, discoveryRegions, discoveryRadii, type DiscoveryFilters } from '../../lib/tradeMarketplace';
import { MarketButton, MarketChoice, MarketField, MarketError, marketStyles as s } from './MarketplaceFields';

export function ProviderLocationFilters({ value, onChange }: { value: DiscoveryFilters; onChange: (value: DiscoveryFilters) => void }) {
    const saved = useLocation();
    const [error, setError] = useState(''), [busy, setBusy] = useState(false);
    const generation = useRef(0), latest = useRef(value); latest.current = value;
    useEffect(() => () => { generation.current++; }, []);
    function change(next: DiscoveryFilters) { generation.current++; setBusy(false); setError(''); onChange(next); }
    async function locate() {
        const ticket = ++generation.current; setBusy(true); setError('');
        onChange({ ...value, nearPostcode: '', latitude: '', longitude: '' });
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const location = await Promise.race([
                (async () => {
                    const permission = await Location.requestForegroundPermissionsAsync();
                    if (permission.status !== 'granted') throw Error('Permission denied');
                    if (ticket !== generation.current) throw Error('Location changed');
                    return Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
                })(),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('Timed out')), 12000); }),
            ]);
            if (ticket === generation.current) onChange({ ...latest.current, nearPostcode: '', latitude: location.coords.latitude.toFixed(4), longitude: location.coords.longitude.toFixed(4) });
        } catch { if (ticket === generation.current) setError('Location is unavailable or permission was denied. Enter a postcode instead.'); }
        finally { if (timer) clearTimeout(timer); if (ticket === generation.current) setBusy(false); }
    }
    return <View style={{ gap: 12 }}>
        <Text style={s.title}>Provider location</Text>
        <MarketField label="Search near postcode" value={value.nearPostcode || ''} maxLength={12} onChange={v => change({ ...value, nearPostcode: v, latitude: '', longitude: '' })} />
        <MarketButton label={busy ? 'Finding your location…' : 'Use current location'} outline disabled={busy} onPress={() => void locate()} />
        {saved.postcode && <MarketButton label="Use saved retail postcode" outline onPress={() => change({ ...value, nearPostcode: saved.postcode!, latitude: '', longitude: '' })} />}
        {!!value.latitude && !!value.longitude && <Text style={s.body}>Current location selected. Entering a postcode replaces it.</Text>}
        <MarketError message={error} />
        <MarketChoice preserveOrder label="Provider radius" value={value.radiusMiles || 'unlimited'} options={discoveryRadii.map(v => ({ value: v, label: v === 'unlimited' ? 'Any distance' : v + ' miles' }))} onChange={v => change({ ...value, radiusMiles: v })} />
        <MarketChoice label="Provider region" value={value.region || ''} options={[{ value: '', label: 'Any region' }, ...discoveryRegions.map(v => ({ value: v, label: v }))]} onChange={v => change({ ...value, region: v })} />
        <MarketField label="County or council area (full name, optional)" value={value.county || ''} onChange={v => change({ ...value, county: v })} />
        <MarketChoice label="Provider order" value={discoveryOrder(value)} options={[{ value: 'name', label: 'Business name A–Z' }, { value: 'nearest', label: 'Nearest first' }]} onChange={v => change({ ...value, sort: v })} />
        <Text style={s.body}>Radius uses straight-line distance from the business postcode centre, not road mileage. Region and county/council area match the provider's base. England, Scotland and Wales only. Service coverage is checked separately.</Text>
        <MarketButton label="Clear location filters" outline onPress={() => change({})} />
    </View>;
}
