"use client"

import type { ReactNode } from 'react'
import { money, vehicleTypes, vehicleConditions, type AdjustmentWhen, type PriceRule } from '@/lib/tradeMarketplace'
import { setAdjustmentWhen, supportsAdjustmentEditing } from '@/lib/tradeMarketplaceApplicability'

const input = 'mt-1 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2.5 min-h-11'
const vehicleLabels = { CAR: 'Cars', SUV: 'SUVs', VAN: 'Vans', MOTORCYCLE: 'Motorcycles', MOTORHOME: 'Motorhomes', LIGHT_COMMERCIAL: 'Light commercial', OTHER: 'Other vehicles' }
const conditionLabels = { RUNNING: 'Running', NON_RUNNING: 'Non-running', DAMAGED: 'Damaged' }

export function PricingApplicabilityEditor({ value, onChange, inspection = false, renderActions }: { value: PriceRule; onChange: (value: PriceRule) => void; inspection?: boolean; renderActions?: (group: 'charges' | 'discounts', id: string) => ReactNode }) {
    if (!value.charges.length && !value.discounts.length) return null
    if (!supportsAdjustmentEditing(value)) return <p>These pricing conditions are preserved. They cannot be edited in this form.</p>
    const policy = value.adjustmentApplicability
    return <section className="space-y-4 rounded-xl border border-[var(--border-default)] p-4">
        <h4 className="font-bold">When your charges and discounts apply</h4>
        {!policy && <p className="text-sm">Your saved amounts are unchanged. To use automatic charges or discounts, choose when every item applies. Leaving all choices untouched preserves your existing settings.</p>}
        {policy && <p className="text-sm">Choose when every charge and discount applies before saving. Your saved amounts and minimum-charge rules are unchanged.</p>}
        {(['charges', 'discounts'] as const).map(group => value[group].map(item => {
            const when = policy?.[group].find(binding => binding.id === item.id)?.when
            const selected = when?.kind === 'MATCH' ? when : null
            const hasSelection = !!(selected?.vehicleTypes?.length || selected?.vehicleConditions?.length)
            const update = (next: AdjustmentWhen | null) => onChange(setAdjustmentWhen(value, group, item.id, next))
            const toggle = (key: 'vehicleTypes' | 'vehicleConditions', option: string, checked: boolean) => {
                const previous = selected?.[key] ?? []
                const next = checked ? [...previous, option] : previous.filter(value => value !== option)
                const updated = { ...(selected ?? { kind: 'MATCH' as const }) }
                if (next.length) Object.assign(updated, { [key]: next })
                else delete updated[key]
                update(updated)
            }
            const amount = 'amountPence' in item ? money(item.amountPence) : (item.basisPoints / 100).toFixed(2).replace(/\.00$/, '') + '%'
            return <fieldset key={group + ':' + item.id} className="space-y-3 rounded-lg border border-[var(--border-default)] p-3">
                <legend className="px-1 font-semibold">{item.label} · {amount} {group === 'charges' ? 'charge' : 'discount'}</legend>
                {renderActions?.(group, item.id)}
                <p className="text-sm text-[var(--text-muted)]">{group === 'charges' ? ('minimumIncludes' in item && item.minimumIncludes ? 'Included when checking the minimum booking charge.' : 'Added after the minimum booking charge.') : value.discountTiming === 'BEFORE_MINIMUM' ? 'Applied before the minimum booking charge.' : 'Applied after the minimum booking charge.'}</p>
                <label className="block text-sm font-semibold">When this {group === 'charges' ? 'charge' : 'discount'} applies
                    <select className={input} required={!!policy} value={when?.kind ?? ''} onChange={event => update(event.target.value === 'ALWAYS' ? { kind: 'ALWAYS' } : event.target.value === 'MATCH' ? { kind: 'MATCH' } : null)}>
                        <option value="">Choose when it applies</option><option value="ALWAYS">Every booking</option><option value="MATCH">Selected vehicles</option>
                    </select>
                </label>
                {selected && <div className="space-y-3">
                    <fieldset className="space-y-2"><legend className="text-sm font-semibold">Vehicle types for {item.label}</legend><div className="flex flex-wrap gap-2">{vehicleTypes.map((type, index) => <label key={type} className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2"><input type="checkbox" checked={selected.vehicleTypes?.includes(type) ?? false} required={!hasSelection && index === 0} onChange={event => toggle('vehicleTypes', type, event.target.checked)} />{vehicleLabels[type]}</label>)}</div></fieldset>
                    {(!inspection || !!selected.vehicleConditions?.length) && <fieldset className="space-y-2"><legend className="text-sm font-semibold">Vehicle conditions for {item.label}</legend><div className="flex flex-wrap gap-2">{vehicleConditions.map(condition => <label key={condition} className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2"><input type="checkbox" checked={selected.vehicleConditions?.includes(condition) ?? false} disabled={inspection && !selected.vehicleConditions?.includes(condition)} onChange={event => toggle('vehicleConditions', condition, event.target.checked)} />{conditionLabels[condition]}</label>)}</div></fieldset>}
                    {!hasSelection && <p className="text-sm" role="status">Choose at least one vehicle type or condition.</p>}
                    <p className="text-sm text-[var(--text-muted)]">Choose one or more options. If you choose both types and conditions, the vehicle must match both groups. An unselected group places no further restriction.</p>
                </div>}
            </fieldset>
        }))}
        <p className="text-sm text-[var(--text-muted)]">{inspection ? policy && [...policy.charges, ...policy.discounts].some(item => item.when.kind === 'MATCH' && item.when.vehicleConditions?.length) ? 'Remove the saved vehicle-condition restrictions before publishing. Inspection pricing can use vehicle types or every booking.' : 'Inspection pricing can use vehicle types or every booking.' : 'These conditions do not enable services for non-running or damaged vehicles. Your service approval and publication checks still apply.'} Saving these settings does not publish your service.</p>
    </section>
}
