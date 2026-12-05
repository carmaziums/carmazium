"use client"
import { vehicleConditions, vehicleConditionLabels, type TransportVehicleConditions } from '@/lib/tradeMarketplace'
import { readTransportVehicleConditions } from '@/lib/tradeMarketplaceEditing'

export function TransportVehicleConditionsEditor({ value, onChange, disabled = false }: {
    value?: TransportVehicleConditions; onChange: (value: TransportVehicleConditions) => void; disabled?: boolean
}) {
    const supported = readTransportVehicleConditions(value)
    if (!supported) return <p role="alert">These saved vehicle condition settings cannot be edited here. They have been retained. Reload compatible settings before saving.</p>
    return <fieldset disabled={disabled} className="space-y-3">
        <legend className="font-bold">Vehicle conditions you support</legend>
        <p className="text-sm">Select only the conditions your business can transport. Existing service approval and insurance checks still apply. Configure any condition-specific charges in your prices.</p>
        <div className="flex flex-wrap gap-3">{vehicleConditions.map(condition => {
            const checked = supported.includes(condition)
            return <label key={condition} className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2">
                <input type="checkbox" aria-label={'Supported vehicle condition: ' + vehicleConditionLabels[condition]} checked={checked}
                    disabled={disabled || (checked && supported.length === 1)}
                    onChange={event => { if (!disabled) { const next = event.target.checked ? [...supported, condition] : supported.filter(item => item !== condition); if (next.length) onChange({ version: 1, supported: vehicleConditions.filter(item => next.includes(item)) }) } }}/>
                {vehicleConditionLabels[condition]}
            </label>
        })}</div>
        <p className="text-sm text-[var(--text-muted)]">Choose at least one condition. Services without an explicit selection continue to support running vehicles only.</p>
    </fieldset>
}
