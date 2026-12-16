"use client"

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { vehicleTypes, vehicleConditions, type AdjustmentWhen, type PriceRule } from '@/lib/tradeMarketplace'
import {
    applyPriceAdjustment, blankAdjustmentDraft, changeDiscountTiming, priceAdjustmentDraft,
    removePriceAdjustment, supportsAdjustmentAmounts, type AdjustmentDraft, type AdjustmentGroup,
} from '@/lib/tradeMarketplaceAdjustmentEditing'
import { PricingApplicabilityEditor } from './PricingApplicabilityEditor'

const input = 'mt-1 min-h-11 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2.5 text-[var(--text-primary)]'
const labels = { CAR: 'Cars', SUV: 'SUVs', VAN: 'Vans', MOTORCYCLE: 'Motorcycles', MOTORHOME: 'Motorhomes', LIGHT_COMMERCIAL: 'Light commercial', OTHER: 'Other vehicles', RUNNING: 'Running', NON_RUNNING: 'Non-running', DAMAGED: 'Damaged' }
type Pending = { group: AdjustmentGroup; replaceId: string | null; draft: AdjustmentDraft }
const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-sm font-semibold">{label}{children}</label>

function AdjustmentForm({ value, pending, inspection, onDraft, onApply, onCancel }: {
    value: PriceRule; pending: Pending; inspection: boolean; onDraft: (draft: AdjustmentDraft) => void
    onApply: (rule: PriceRule) => void; onCancel: () => void
}) {
    const { draft, group, replaceId } = pending, charge = group === 'charges', noun = charge ? 'charge' : 'discount'
    const match = useRef<Extract<AdjustmentWhen, { kind: 'MATCH' }>>(draft.when?.kind === 'MATCH' ? structuredClone(draft.when) : { kind: 'MATCH' })
    const update = (patch: Partial<AdjustmentDraft>) => onDraft({ ...draft, ...patch })
    const toggle = (key: 'vehicleTypes' | 'vehicleConditions', option: string, checked: boolean) => {
        const previous = match.current[key] ?? []
        const values = checked ? [...previous, option] : previous.filter(value => value !== option)
        const next = { ...match.current }
        if (values.length) Object.assign(next, { [key]: values }); else delete next[key]
        match.current = next; update({ when: next })
    }
    let next: PriceRule | null = null, error = ''
    try { next = applyPriceAdjustment(value, group, draft, replaceId, inspection) }
    catch (cause) { error = cause instanceof Error ? cause.message : 'Complete this adjustment before applying it.' }
    return <fieldset className="space-y-4 rounded-xl border border-[var(--border-default)] p-4">
        <legend className="px-1 font-bold">{replaceId === null ? 'Add' : 'Edit'} {noun}</legend>
        <p className="text-sm">Your current price stays unchanged until you apply this {noun}.</p>
        <Field label="Adjustment label"><input aria-label="Adjustment label" className={input} autoFocus required maxLength={200} value={draft.label} onChange={event => update({ label: event.target.value })}/></Field>
        {!charge && <Field label="Discount type"><select aria-label="Discount type" className={input} value={draft.kind} onChange={event => update({ kind: event.target.value as AdjustmentDraft['kind'] })}>
            <option value="">Choose discount type</option><option value="FIXED">Fixed amount</option><option value="PERCENT">Percentage</option>
        </select></Field>}
        {(charge || draft.kind === 'FIXED') && <Field label={charge ? 'Charge amount (£)' : 'Discount amount (£)'}><input aria-label={charge ? 'Charge amount (£)' : 'Discount amount (£)'} className={input} inputMode="decimal" required value={draft.pounds} onChange={event => update({ pounds: event.target.value })}/></Field>}
        {!charge && draft.kind === 'PERCENT' && <Field label="Discount percentage (%)"><input aria-label="Discount percentage (%)" className={input} inputMode="decimal" required value={draft.percent} onChange={event => update({ percent: event.target.value })}/></Field>}
        {charge && <Field label="How this charge affects the minimum"><select aria-label="How this charge affects the minimum" className={input} value={draft.minimumIncludes} onChange={event => update({ minimumIncludes: event.target.value as AdjustmentDraft['minimumIncludes'] })}>
            <option value="">Choose minimum treatment</option><option value="INCLUDED">Included in minimum</option><option value="AFTER_MINIMUM">After minimum</option>
        </select></Field>}
        <Field label="When this adjustment applies"><select aria-label="When this adjustment applies" className={input} value={draft.when?.kind ?? ''} onChange={event => update({ when: event.target.value === 'ALWAYS' ? { kind: 'ALWAYS' } : event.target.value === 'MATCH' ? structuredClone(match.current) : null })}>
            <option value="">Choose when it applies</option><option value="ALWAYS">Every booking</option><option value="MATCH">Selected vehicles</option>
        </select></Field>
        {draft.when?.kind === 'MATCH' && <div className="space-y-3">
            <fieldset className="space-y-2"><legend className="font-semibold">Vehicle types</legend><div className="flex flex-wrap gap-2">{vehicleTypes.map(type => <label key={type} className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2"><input type="checkbox" checked={draft.when?.kind === 'MATCH' && !!draft.when.vehicleTypes?.includes(type)} onChange={event => toggle('vehicleTypes', type, event.target.checked)}/>{labels[type]}</label>)}</div></fieldset>
            {(!inspection || !!draft.when.vehicleConditions?.length) && <fieldset className="space-y-2"><legend className="font-semibold">Vehicle conditions</legend><div className="flex flex-wrap gap-2">{vehicleConditions.map(condition => <label key={condition} className="flex min-h-11 items-center gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2"><input type="checkbox" checked={draft.when?.kind === 'MATCH' && !!draft.when.vehicleConditions?.includes(condition)} disabled={inspection && !match.current.vehicleConditions?.includes(condition)} onChange={event => toggle('vehicleConditions', condition, event.target.checked)}/>{labels[condition]}</label>)}</div></fieldset>}
            <p className="text-sm">Select at least one type or condition. When both groups are selected, the vehicle must match both.</p>
        </div>}
        <p className="text-sm">{inspection ? 'Inspection adjustments use vehicle types or every booking. Remove any saved vehicle-condition restriction.' : 'Pricing conditions do not enable non-running or damaged-vehicle services; existing approval checks still apply.'}</p>
        {error && <p role="alert" className="text-sm">{error}</p>}
        <div className="flex flex-wrap gap-3"><Button type="button" disabled={!next} className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" onClick={() => { if (next) onApply(next) }}>Apply {noun}</Button><Button type="button" variant="outline" className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" onClick={onCancel}>Cancel {noun} changes</Button></div>
        <p className="text-sm">Apply or cancel this adjustment before saving the service.</p>
        <input className="sr-only" aria-label="Finish editing the charge or discount" tabIndex={-1} required value="" onChange={() => {}} ref={node => { node?.setCustomValidity('Apply or cancel this adjustment before saving.') }}/>
    </fieldset>
}

export function PricingAdjustmentsEditor({ value, onChange, inspection = false, onPendingChange }: {
    value: PriceRule; onChange: (value: PriceRule) => void; inspection?: boolean; onPendingChange?: (pending: boolean) => void
}) {
    const [pending, setPending] = useState<Pending | null>(null), [error, setError] = useState('')
    const report = useRef(onPendingChange), trigger = useRef<HTMLElement | null>(null); report.current = onPendingChange
    const close = () => { setPending(null) }
    useEffect(() => { report.current?.(!!pending); if (!pending) trigger.current?.focus(); return () => report.current?.(false) }, [!!pending])
    if (!supportsAdjustmentAmounts(value)) return <p>These adjustment settings cannot be edited here. Your existing rules are preserved.</p>
    const begin = (group: AdjustmentGroup, id: string | null = null) => {
        try { trigger.current = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null; setPending({ group, replaceId: id, draft: id === null ? blankAdjustmentDraft(value, group) : priceAdjustmentDraft(value, group, id) }); setError('') }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'This adjustment could not be opened.') }
    }
    const remove = (group: AdjustmentGroup, id: string) => {
        try { onChange(removePriceAdjustment(value, group, id)); setError('') }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'This adjustment could not be removed.') }
    }
    return <section className="space-y-4" aria-label="Charges and discounts">
        <fieldset disabled={!!pending} className="space-y-4">
            <legend className="font-bold">Charges and discounts</legend>
            <div className="flex flex-wrap gap-3"><Button type="button" variant="outline" className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={value.charges.length >= 100} onClick={() => begin('charges')}>Add charge</Button><Button type="button" variant="outline" className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={value.discounts.length >= 100} onClick={() => begin('discounts')}>Add discount</Button></div>
            {!!value.discounts.length && <Field label="When discounts are deducted"><select aria-label="When discounts are deducted" className={input} value={value.discountTiming} onChange={event => onChange(changeDiscountTiming(value, event.target.value as PriceRule['discountTiming']))}>
                <option value="BEFORE_MINIMUM">Before the minimum</option><option value="AFTER_MINIMUM">After the minimum</option>
            </select><span className="mt-2 block text-sm font-normal">This applies to all discounts. Before-minimum discounts keep the price floor; after-minimum discounts can reduce the price floor. Percentage discounts use the same price base and do not compound.</span></Field>}
            <PricingApplicabilityEditor value={value} onChange={onChange} inspection={inspection} renderActions={(group, id) => <div className="flex flex-wrap gap-3">
                <Button type="button" variant="outline" className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" onClick={() => begin(group, id)}>Edit {group === 'charges' ? 'charge' : 'discount'}</Button>
                <Button type="button" variant="outline" className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" onClick={() => remove(group, id)}>Remove {group === 'charges' ? 'charge' : 'discount'}</Button>
            </div>}/>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {pending && <AdjustmentForm value={value} pending={pending} inspection={inspection} onDraft={draft => setPending({ ...pending, draft })} onCancel={close} onApply={next => { onChange(next); close() }}/>}
    </section>
}
