"use client"

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import type { PriceRule } from '@/lib/tradeMarketplace'
import { billableLegChoices, setBillableLegs, type BillableLeg } from '@/lib/tradeMarketplaceMileageEditing'

export function BillableLegChoices({ selected, onChange, disabled = false, autoFocus = false }: {
    selected: readonly BillableLeg[]; onChange: (legs: BillableLeg[]) => void; disabled?: boolean; autoFocus?: boolean
}) {
    return <fieldset disabled={disabled} className="space-y-3">
        <legend className="font-semibold">Journey parts included in mileage price</legend>
        {billableLegChoices.map((choice, index) => <label key={choice.value} className="flex min-h-11 items-center gap-3 rounded-xl border border-[var(--border-default)] px-3 py-2">
            <input type="checkbox" aria-label={choice.label} checked={selected.includes(choice.value)} autoFocus={autoFocus && index === 0} required={selected.length === 0 && index === 0}
                onChange={event => { if (!disabled) onChange(event.target.checked ? [...selected, choice.value] : selected.filter(leg => leg !== choice.value)) }}/><span>{choice.label}</span>
        </label>)}
        {!selected.length && <p role="alert" className="text-sm">Choose at least one journey part.</p>}
        <p className="text-sm">The selected road distances are counted once and added together. Your mileage rate, progressive rates or whole-journey band applies to that combined distance.</p>
        {selected.some(leg => leg !== 'COLLECTION_TO_DESTINATION') && <p className="text-sm">Base journeys require an approved operating base and available route pricing before customers can receive a quote. Saving these choices does not activate publication.</p>}
    </fieldset>
}

/** Local draft protects empty selections and concurrent unrelated amount edits. */
export function PricingLegsEditor({ value, onChange, disabled = false, onPendingChange }: {
    value: PriceRule; onChange: (rule: PriceRule) => void; disabled?: boolean; onPendingChange?: (pending: boolean) => void
}) {
    const [draft, setDraft] = useState<BillableLeg[] | null>(null)
    const source = useRef(''), trigger = useRef<HTMLButtonElement | null>(null), restoreFocus = useRef(false), report = useRef(onPendingChange)
    report.current = onPendingChange
    const live = useRef({ value, draft, disabled, onChange }); live.current = { value, draft, disabled, onChange }
    const pending = draft !== null
    useEffect(() => { report.current?.(pending); if (!pending && restoreFocus.current) { trigger.current?.focus(); restoreFocus.current = false } return () => report.current?.(false) }, [pending])
    const fingerprint = JSON.stringify({ kind: value.model.kind, legs: value.billableLegs })
    let next: PriceRule | null = null, error = ''
    if (draft) {
        try {
            if (source.current !== fingerprint) throw new Error('The saved journey parts changed while you were editing. Cancel and reopen this edit.')
            next = setBillableLegs(value, draft)
        } catch (cause) { error = cause instanceof Error ? cause.message : 'Complete the journey parts.' }
    }
    if (pending) return <fieldset disabled={disabled} className="space-y-4 rounded-xl border border-[var(--border-default)] p-4">
        <legend className="px-1 font-bold">Edit mileage journey parts</legend>
        <p className="text-sm">Your current price stays unchanged until you apply these choices.</p>
        <BillableLegChoices selected={draft!} onChange={setDraft} disabled={disabled} autoFocus/>
        {error && <p role="alert" className="text-sm">{error}</p>}
        <div className="flex flex-wrap gap-3">
            <Button type="button" className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={disabled || !next} onClick={() => {
                const current = live.current
                if (current.disabled || current.draft === null || source.current !== JSON.stringify({ kind: current.value.model.kind, legs: current.value.billableLegs })) return
                let applied: PriceRule
                try { applied = setBillableLegs(current.value, current.draft) } catch { return }
                current.onChange(applied); setDraft(null)
            }}>Apply journey parts</Button>
            <Button type="button" variant="outline" className="min-h-11" disabled={disabled} onClick={() => { if (!disabled) setDraft(null) }}>Cancel journey changes</Button>
        </div>
        <p className="text-sm">Apply or cancel these choices before saving the service.</p>
        <input className="sr-only" aria-label="Finish editing mileage journey parts" tabIndex={-1} required value="" onChange={() => {}} ref={node => { node?.setCustomValidity('Apply or cancel the journey changes before saving.') }}/>
    </fieldset>
    return <section className="space-y-3" aria-label="Mileage journey parts">
        <p className="font-semibold">Journey parts included in mileage price</p>
        <ul className="list-disc pl-5">{value.billableLegs.map(leg => <li key={leg}>{billableLegChoices.find(choice => choice.value === leg)?.label}</li>)}</ul>
        <p className="text-sm">Your selected road distances are counted once and added together for mileage pricing.</p>
        <Button ref={trigger} type="button" variant="outline" className="min-h-11" disabled={disabled} onClick={() => {
            if (disabled) return
            restoreFocus.current = true
            source.current = fingerprint; setDraft([...value.billableLegs])
        }}>Change mileage journey parts</Button>
    </section>
}
