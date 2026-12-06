import React from 'react';
import { Text, View } from 'react-native';
import { themeMode } from '../../constants/colors';
import { marketStyles as s } from './MarketplaceFields';

/** One accessible phrase; the provider name remains an unbroken, unmodified text token. */
export function NativeRoutingAttribution({ routeMiles, attribution }: { routeMiles?: number | null; attribution?: string | null }) {
    const distance = typeof routeMiles === 'number' && Number.isFinite(routeMiles) ? 'Road distance: ' + routeMiles.toFixed(1) + ' miles.' : '';
    if (!distance && !attribution) return null;
    const label = [distance, attribution].filter(Boolean).join(' ');
    return <View accessible accessibilityRole="text" accessibilityLabel={label}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ gap: 4 }}>
            {!!distance && <Text style={s.body}>{distance}</Text>}
            {!!attribution && <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline' }}>
                {attribution.split(/(Google Maps)/).filter(Boolean).map((part, index) => part === 'Google Maps'
                    ? <Text key={index} style={[s.body, { flexShrink: 0, fontSize: 16, fontWeight: '400', fontStyle: 'normal', letterSpacing: 0, color: themeMode === 'dark' ? '#FFFFFF' : '#1F1F1F' }]}>{part}</Text>
                    : <Text key={index} style={[s.body, { flexShrink: 1 }]}>{part}</Text>)}
            </View>}
        </View>
    </View>;
}
