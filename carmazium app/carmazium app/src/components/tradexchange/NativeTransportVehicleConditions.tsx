import React from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { vehicleConditions, vehicleConditionLabels, type TransportVehicleConditions } from '../../lib/tradeMarketplace';
import { readTransportVehicleConditions } from '../../lib/tradeMarketplaceEditing';
import { marketStyles as s } from '../marketplace/MarketplaceFields';

export function NativeTransportVehicleConditions({ value, onChange, disabled = false }: {
    value?: TransportVehicleConditions; onChange: (value: TransportVehicleConditions) => void; disabled?: boolean;
}) {
    const supported = readTransportVehicleConditions(value);
    if (!supported) return <Text accessibilityRole="alert" style={s.body}>These saved vehicle condition settings cannot be edited here. They have been retained. Reload compatible settings before saving.</Text>;
    return <View style={{ gap: 12 }}>
        <Text accessibilityRole="header" style={[s.body, { fontWeight: '700' }]}>Vehicle conditions you support</Text>
        <Text style={s.body}>Select only the conditions your business can transport. Existing service approval and insurance checks still apply. Configure any condition-specific charges in your prices.</Text>
        {vehicleConditions.map(condition => {
            const checked = supported.includes(condition), locked = disabled || (checked && supported.length === 1);
            return <TouchableOpacity key={condition} accessibilityRole="checkbox" accessibilityLabel={'Supported vehicle condition: ' + vehicleConditionLabels[condition]}
                accessibilityState={{ checked, disabled: locked }} disabled={locked} style={{ minHeight: 48, justifyContent: 'center', paddingVertical: 10 }}
                onPress={() => { if (locked) return; const next = checked ? supported.filter(item => item !== condition) : [...supported, condition]; if (next.length) onChange({ version: 1, supported: vehicleConditions.filter(item => next.includes(item)) }); }}>
                <Text style={[s.body, { fontWeight: checked ? '700' : '400' }]}>{checked ? '✓ ' : '○ '}{vehicleConditionLabels[condition]}</Text>
            </TouchableOpacity>;
        })}
        <Text style={s.body}>Choose at least one condition. Services without an explicit selection continue to support running vehicles only.</Text>
    </View>;
}
