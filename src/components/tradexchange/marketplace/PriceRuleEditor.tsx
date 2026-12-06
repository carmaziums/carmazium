"use client"

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { parsePounds, type PriceRule } from '@/lib/tradeMarketplace'
import { supportsAdjustmentEditing } from '@/lib/tradeMarketplaceApplicability'
import { blankMileageDraft, mileageDraftFromModel, parseMileageDraft, parseBillableLegs, replacePricingModel, type BillableLeg, type MileageModelKind, type MileageRowDraft } from '@/lib/tradeMarketplaceMileageEditing'
import { PricingAdjustmentsEditor } from './PricingAdjustmentsEditor'
import { BillableLegChoices, PricingLegsEditor } from './PricingLegsEditor'

const input = 'mt-1 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2.5 min-h-11'
type EditableKind = 'FIXED' | 'MILEAGE' | MileageModelKind
const multipleRates = (kind: string): kind is MileageModelKind => kind === 'TIERED_MILEAGE' || kind === 'BANDED_MILEAGE'
function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="block text-sm font-semibold">{label}{children}</label>
}
function Amount({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
    const [text, setText] = useState((value / 100).toFixed(2))
    const emitted = useRef(value)
    useEffect(() => { if (value !== emitted.current) { emitted.current = value; setText((value / 100).toFixed(2)) } }, [value])
    return <Field label={label}><input aria-label={label} className={input} inputMode="decimal" required value={text} onChange={e => {
        const next = e.target.value
        setText(next)
        try { const amount = parsePounds(next); emitted.current = amount; onChange(amount); e.target.setCustomValidity('') }
        catch { e.target.setCustomValidity('Enter pounds with up to two decimal places.') }
    }} /></Field>
}
function MileageRows({ kind, rows, onChange }: { kind: MileageModelKind; rows: MileageRowDraft[]; onChange: (rows: MileageRowDraft[]) => void }) {
    const update = (index: number, next: MileageRowDraft) => onChange(rows.map((row, i) => i === index ? next : row))
    return <div className="space-y-3">
        <p className="text-sm">{kind === 'TIERED_MILEAGE'
            ? 'Progressive rates: each part of the journey uses the rate for that mileage range. Earlier miles keep their earlier rate.'
            : 'Whole-journey bands: the total journey distance selects one band. That band’s rate applies to every mile.'}</p>
        {rows.map((row, index) => <fieldset key={index} className="rounded-xl border border-[var(--border-default)] p-3 space-y-3">
            <legend className="font-semibold">Rate {index + 1}</legend>
            {row.upToMiles === null ? <p className="text-sm font-semibold">{index === 0 ? 'All distances' : rows[index - 1].upToMiles ? 'Over ' + rows[index - 1].upToMiles + ' miles' : 'Final range with no upper limit'}</p> :
                <Field label={'Upper mileage limit for rate ' + (index + 1)}><input aria-label={'Upper mileage limit for rate ' + (index + 1)} className={input} inputMode="numeric" required pattern="[0-9]+" value={row.upToMiles} onChange={e => update(index, { ...row, upToMiles: e.target.value })}/></Field>}
            <Field label={'Price per mile for rate ' + (index + 1) + ' (£)'}><input aria-label={'Price per mile for rate ' + (index + 1) + ' (£)'} className={input} inputMode="decimal" required pattern="[0-9]+([.][0-9]{1,2})?" value={row.poundsPerMile} onChange={e => update(index, { ...row, poundsPerMile: e.target.value })}/></Field>
            {row.upToMiles !== null && <Button type="button" variant="outline" onClick={() => onChange(rows.filter((_, i) => i !== index))}>Remove rate {index + 1}</Button>}
        </fieldset>)}
        <Button type="button" variant="outline" disabled={rows.length >= 100} onClick={() => onChange([...rows.slice(0, -1), { upToMiles: '', poundsPerMile: '' }, rows[rows.length - 1]])}>Add mileage limit</Button>
        <p className="text-sm text-[var(--text-muted)]">Use increasing whole-mile limits from 1 to 50,000. The final range always covers longer journeys. The rates apply to the combined distance of your selected journey parts.</p>
    </div>
}
function useModelDraft(initial: PriceRule['model'] | null, fixedOnly: boolean) {
    const [kind, setKind] = useState<EditableKind>(initial && initial.kind !== 'HOURLY' ? initial.kind : fixedOnly ? 'FIXED' : 'MILEAGE')
    const [drafts, setDrafts] = useState<Record<EditableKind, { amount: string; rows: MileageRowDraft[] }>>(() => ({
        FIXED: { amount: initial?.kind === 'FIXED' ? (initial.pricePence / 100).toFixed(2) : '', rows: blankMileageDraft() },
        MILEAGE: { amount: initial?.kind === 'MILEAGE' ? (initial.pencePerMile / 100).toFixed(2) : '', rows: blankMileageDraft() },
        TIERED_MILEAGE: { amount: '', rows: initial?.kind === 'TIERED_MILEAGE' ? mileageDraftFromModel(initial) : blankMileageDraft() },
        BANDED_MILEAGE: { amount: '', rows: initial?.kind === 'BANDED_MILEAGE' ? mileageDraftFromModel(initial) : blankMileageDraft() },
    }))
    const { amount, rows } = drafts[kind]
    const setAmount = (next: string) => setDrafts(previous => ({ ...previous, [kind]: { ...previous[kind], amount: next } }))
    const setRows = (next: MileageRowDraft[]) => setDrafts(previous => ({ ...previous, [kind]: { ...previous[kind], rows: next } }))
    const changeKind = (next: EditableKind) => setKind(next)
    let model: PriceRule['model'] | null = null, error = ''
    try {
        model = multipleRates(kind) ? parseMileageDraft(kind, rows) : kind === 'FIXED'
            ? { kind, pricePence: parsePounds(amount) } : { kind, pencePerMile: parsePounds(amount) }
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Complete the prices and mileage limits.' }
    return { kind, changeKind, amount, setAmount, rows, setRows, model, error }
}
type ModelDraft = ReturnType<typeof useModelDraft>
function ModelFields({ draft, fixedOnly }: { draft: ModelDraft; fixedOnly: boolean }) {
    return <div className="space-y-3">
        <Field label="Pricing method"><select aria-label="Pricing method" className={input} value={draft.kind} onChange={e => draft.changeKind(e.target.value as EditableKind)}>
            {!fixedOnly && <><option value="MILEAGE">One price per mile</option><option value="TIERED_MILEAGE">Progressive rates</option><option value="BANDED_MILEAGE">Whole-journey bands</option></>}
            <option value="FIXED">Fixed service price</option>
        </select></Field>
        {multipleRates(draft.kind) ? <MileageRows kind={draft.kind} rows={draft.rows} onChange={draft.setRows}/> :
            <Field label={draft.kind === 'MILEAGE' ? 'Your rate per mile (£)' : 'Your fixed price (£)'}><input aria-label={draft.kind === 'MILEAGE' ? 'Your rate per mile (£)' : 'Your fixed price (£)'} className={input} inputMode="decimal" value={draft.amount} onChange={e => draft.setAmount(e.target.value)}/></Field>}
    </div>
}
function Replacement({ value, fixedOnly, onApply, onCancel }: { value: PriceRule; fixedOnly: boolean; onApply: (rule: PriceRule) => void; onCancel: () => void }) {
    const draft = useModelDraft(value.model, fixedOnly), [legs, setLegs] = useState<BillableLeg[]>(() => [...value.billableLegs])
    const original = useRef(JSON.stringify({ model: value.model, legs: value.billableLegs }))
    const live = useRef({ value, model: draft.model, legs, onApply }); live.current = { value, model: draft.model, legs, onApply }
    let next: PriceRule | null = null, error = draft.error
    try {
        if (original.current !== JSON.stringify({ model: value.model, legs: value.billableLegs })) throw new Error('The pricing method or journey parts changed while you were editing. Cancel and reopen this replacement.')
        if (draft.model) next = replacePricingModel(value, draft.model, legs)
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Complete the pricing replacement.' }
    return <fieldset className="space-y-4 rounded-xl border border-[var(--border-default)] p-4">
        <legend className="font-bold">Replace pricing method or rates</legend>
        <p className="text-sm">Your current rule stays unchanged until you apply this replacement. Minimum, call-out, VAT, charges and discounts will be retained.</p>
        <ModelFields draft={draft} fixedOnly={fixedOnly}/>
        {draft.kind !== 'FIXED' ? <BillableLegChoices selected={legs} onChange={setLegs}/> : value.billableLegs.length > 0 && <p className="text-sm">Applying a fixed price removes the mileage journey parts. Switching back before applying keeps your current selections.</p>}
        {error && <p role="alert" className="text-sm">{error}</p>}
        <div className="flex flex-wrap gap-3"><Button type="button" className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={!next} onClick={() => {
            const current = live.current
            if (!current.model || original.current !== JSON.stringify({ model: current.value.model, legs: current.value.billableLegs })) return
            let applied: PriceRule
            try { applied = replacePricingModel(current.value, current.model, current.legs) } catch { return }
            current.onApply(applied)
        }}>Apply replacement</Button><Button type="button" variant="outline" onClick={onCancel}>Cancel replacement</Button></div>
        <p className="text-sm">Apply or cancel this replacement before saving the service.</p>
        <input className="sr-only" aria-label="Finish changing the pricing method" tabIndex={-1} required value="" onChange={() => {}} ref={node => { node?.setCustomValidity('Apply or cancel the pricing method change before saving.') }}/>
    </fieldset>
}
function NewPrice({ fixedOnly, onChange }: { fixedOnly: boolean; onChange: (value: PriceRule) => void }) {
    const draft = useModelDraft(null, fixedOnly), [legs, setLegs] = useState<BillableLeg[]>([])
    const [minimum, setMinimum] = useState(''), [base, setBase] = useState(''), [taxMode, setTaxMode] = useState(''), [taxRate, setTaxRate] = useState('')
    const complex = multipleRates(draft.kind)
    let rule: PriceRule | null = null, error = draft.error
    try {
        if (draft.model) {
            let tax: PriceRule['tax'] = { mode: 'NONE' }
            if (!['NONE', 'INCLUSIVE', 'EXCLUSIVE'].includes(taxMode)) throw new Error('Choose your VAT treatment.')
            if (taxMode !== 'NONE') {
                const basisPoints = parsePounds(taxRate)
                if (basisPoints > 10000) throw new Error('VAT rate must be between 0 and 100%.')
                tax = { mode: taxMode as 'INCLUSIVE' | 'EXCLUSIVE', basisPoints }
            }
            rule = { version: 'draft', model: draft.model, billableLegs: draft.kind === 'FIXED' ? [] : parseBillableLegs(legs),
                minimumPence: complex ? parsePounds(minimum) : 0, basePence: complex ? parsePounds(base) : 0,
                discountTiming: 'BEFORE_MINIMUM', charges: [], discounts: [], tax }
        }
    } catch (cause) { error = cause instanceof Error ? cause.message : 'Complete the price settings.' }
    return <div className="space-y-4"><ModelFields draft={draft} fixedOnly={fixedOnly}/>
        {draft.kind !== 'FIXED' && <BillableLegChoices selected={legs} onChange={setLegs}/>}
        <div className="grid gap-4 sm:grid-cols-2">
            {complex && <><Field label="Minimum booking charge (£)"><input aria-label="Minimum booking charge (£)" className={input} inputMode="decimal" value={minimum} onChange={e => setMinimum(e.target.value)}/></Field>
            <Field label="Additional base / call-out (£)"><input aria-label="Additional base / call-out (£)" className={input} inputMode="decimal" value={base} onChange={e => setBase(e.target.value)}/></Field></>}
            <Field label="Provider VAT treatment"><select aria-label="Provider VAT treatment" className={input} value={taxMode} onChange={e => setTaxMode(e.target.value)}><option value="">Choose VAT treatment</option><option value="NONE">No VAT charged</option><option value="INCLUSIVE">VAT included in prices</option><option value="EXCLUSIVE">VAT added to prices</option></select></Field>
            {taxMode && taxMode !== 'NONE' && <Field label="VAT rate (%)"><input aria-label="VAT rate (%)" className={input} inputMode="decimal" value={taxRate} onChange={e => setTaxRate(e.target.value)}/></Field>}
            <p className="text-sm sm:col-span-2">{complex ? 'Enter your minimum and call-out charge explicitly, including 0 when none applies. ' : ''}Choose the VAT treatment that applies to your business.</p>
        </div>
        {error && <p role="alert" className="text-sm">{error}</p>}
        <Button type="button" variant="outline" className="min-h-11 disabled:opacity-100 disabled:bg-[var(--bg-input)] disabled:text-[var(--text-primary)]" disabled={!rule} onClick={() => { if (rule) onChange(rule) }}>Set price</Button>
        {!complex && <p className="text-sm text-[var(--text-muted)]">Enter your price. Then confirm minimum charges and VAT below.</p>}
    </div>
}
export function PriceRuleEditor({ value, onChange, fixedOnly = false }: { value: PriceRule | null; onChange: (value: PriceRule) => void; fixedOnly?: boolean }) {
    const [replacing, setReplacing] = useState(false), [adjustmentPending, setAdjustmentPending] = useState(false), [legsPending, setLegsPending] = useState(false)
    if (!value) return <NewPrice fixedOnly={fixedOnly} onChange={onChange}/>
    if (!supportsAdjustmentEditing(value) || (fixedOnly && value.model.kind !== 'FIXED')) return <p className="rounded-xl border p-4">This service has pricing rules that cannot be edited here. They are preserved when other settings are saved.</p>
    const model = value.model
    return <div className="space-y-5">
        {replacing ? <Replacement value={value} fixedOnly={fixedOnly} onCancel={() => setReplacing(false)} onApply={next => {
            onChange(next); setReplacing(false)
        }}/> : !fixedOnly && <Button type="button" variant="outline" disabled={adjustmentPending || legsPending} onClick={() => setReplacing(true)}>Change pricing method or rates</Button>}
        <fieldset disabled={replacing} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
                {model.kind === 'MILEAGE' && <Amount label="Price per road mile (£)" value={model.pencePerMile} onChange={n => onChange({ ...value, model: { kind: 'MILEAGE', pencePerMile: n } })}/>}
                {model.kind === 'FIXED' && <Amount label="Fixed service price (£)" value={model.pricePence} onChange={n => onChange({ ...value, model: { kind: 'FIXED', pricePence: n } })}/>}
                {(model.kind === 'TIERED_MILEAGE' || model.kind === 'BANDED_MILEAGE') && <div className="sm:col-span-2 space-y-2">
                    <p className="font-semibold">{model.kind === 'TIERED_MILEAGE' ? 'Progressive mileage rates' : 'Whole-journey mileage bands'}</p>
                    <p className="text-sm">{model.kind === 'TIERED_MILEAGE' ? 'Each mileage range uses its own rate.' : 'The total distance selects one rate for every mile.'}</p>
                    <ul className="list-disc pl-5 text-sm">{(model.kind === 'TIERED_MILEAGE' ? model.tiers : model.bands).map((row, index) => <li key={index}>{row.upToMiles === null ? (index === 0 ? 'All distances' : 'Over ' + (model.kind === 'TIERED_MILEAGE' ? model.tiers : model.bands)[index - 1].upToMiles + ' miles') : (index === 0 ? 'Up to ' : 'Over ' + (model.kind === 'TIERED_MILEAGE' ? model.tiers : model.bands)[index - 1].upToMiles + ' and up to ') + row.upToMiles + ' miles'}: £{(row.pencePerMile / 100).toFixed(2)} per mile</li>)}</ul>
                </div>}
                <Amount label="Minimum booking charge (£)" value={value.minimumPence} onChange={n => onChange({ ...value, minimumPence: n })}/>
                <Amount label="Additional base / call-out (£)" value={value.basePence} onChange={n => onChange({ ...value, basePence: n })}/>
                <Field label="Provider VAT treatment"><select aria-label="Provider VAT treatment" className={input} value={value.tax.mode} onChange={e => onChange({ ...value, tax: e.target.value === 'NONE' ? { mode: 'NONE' } : { mode: e.target.value as 'INCLUSIVE' | 'EXCLUSIVE', basisPoints: value.tax.mode === 'NONE' ? 0 : value.tax.basisPoints } })}><option value="NONE">No VAT charged</option><option value="INCLUSIVE">VAT included in prices</option><option value="EXCLUSIVE">VAT added to prices</option></select></Field>
                {value.tax.mode !== 'NONE' && <Field label="VAT rate (%)"><input aria-label="VAT rate (%)" className={input} required type="number" min={0} max={100} step="0.01" value={value.tax.basisPoints / 100} onChange={e => { try { const basisPoints = parsePounds(e.target.value); if (basisPoints > 10000) throw new Error(); e.target.setCustomValidity(''); onChange({ ...value, tax: { mode: value.tax.mode as 'INCLUSIVE' | 'EXCLUSIVE', basisPoints } }) } catch { e.target.setCustomValidity('Enter a valid VAT rate from 0 to 100%.') } }}/></Field>}
                <p className="sm:col-span-2 text-sm text-[var(--text-muted)]">Your minimum is a price floor, not an extra fee. We add the call-out to the mileage or fixed charge, then apply the minimum once. {model.kind !== 'FIXED' && 'Mileage pricing uses your selected journey parts. '}Confirm your VAT treatment before publication.</p>
            </div>
            {model.kind !== 'FIXED' && <PricingLegsEditor value={value} onChange={onChange} disabled={adjustmentPending || replacing} onPendingChange={setLegsPending}/>}
            <fieldset disabled={legsPending}><PricingAdjustmentsEditor value={value} onChange={onChange} inspection={fixedOnly} onPendingChange={setAdjustmentPending}/></fieldset>
        </fieldset>
    </div>
}
