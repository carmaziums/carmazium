"use client"
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { serviceLabels, transportOverrideFields, type TransportCategory, type TransportSettings, type OfferingConfiguration } from '@/lib/tradeMarketplace'
import { ServiceConfigurationEditor } from './ServiceConfigurationEditor'
import { transportConditionSettingsEditable } from '@/lib/tradeMarketplaceEditing'
const labels = { pricing: 'Pricing', collectionCoverage: 'Collection coverage', destinationCoverage: 'Destination coverage', vehicleTypes: 'Supported vehicles', transportVehicleConditions: 'Vehicle conditions', availability: 'Availability', description: 'Description' }
export function TransportSettingsEditor({ value, onChange }: { value: TransportSettings; onChange: (value: TransportSettings) => void }) {
    const [service, setService] = useState<TransportCategory>('recovery')
    const overrides = value.overrides[service] || {}
    const resolved = { ...value.defaults, ...overrides }
    function edit(next: OfferingConfiguration) {
        const updated = { ...overrides }
        for (const key of transportOverrideFields) if (JSON.stringify(next[key]) !== JSON.stringify(resolved[key])) Object.assign(updated, { [key]: next[key] })
        onChange({ ...value, overrides: { ...value.overrides, [service]: updated } })
    }
    if (!transportConditionSettingsEditable(value)) return <p role="alert">These saved vehicle condition settings cannot be edited here. They have been retained. Reload compatible settings before saving.</p>
    return <div className="space-y-6">
        <div><h3 className="text-xl font-bold">Vehicle Transportation · shared settings</h3><p className="mt-2 text-sm">Configure delivery, collection and recovery once. Explicit service overrides take precedence. Saving prepares all three drafts; each service must pass its own publication checks.</p></div>
        <ServiceConfigurationEditor hideTitle category="delivery" value={value.defaults} onChange={defaults => onChange({ ...value, defaults })} />
        <details className="rounded-xl border border-[var(--border-default)] p-4 space-y-4"><summary className="cursor-pointer font-bold">Service-specific overrides</summary><p className="mt-3 text-sm">Change only the settings that differ. Removing an override restores the current shared setting. Existing differences are preserved when adopting shared settings.</p>
            <label className="block text-sm font-semibold">Service to customise<select className="mt-2 block w-full min-h-11 rounded-xl border bg-[var(--bg-input)] p-3" value={service} onChange={e => setService(e.target.value as TransportCategory)}>{(['delivery','collection','recovery'] as const).map(c => <option key={c} value={c}>{serviceLabels[c]}</option>)}</select></label>
            <div className="flex flex-wrap gap-2">{transportOverrideFields.map(key => key in overrides ? <Button key={key} type="button" variant="outline" onClick={() => { const next = { ...overrides }; delete next[key]; onChange({ ...value, overrides: { ...value.overrides, [service]: next } }) }}>Reset {labels[key].toLowerCase()} to shared</Button> : <span key={key} className="text-sm rounded-lg bg-[var(--bg-input)] p-2">{labels[key]}: shared</span>)}</div>
            <ServiceConfigurationEditor key={service} hideTitle category={service} value={resolved} onChange={edit} />
        </details>
        <p className="text-sm text-[var(--text-muted)]">Shared hours describe the same transport resources; they do not create three independent booking capacities. Capacity reservations and checkout remain inactive until the booking safeguards are verified.</p>
    </div>
}
