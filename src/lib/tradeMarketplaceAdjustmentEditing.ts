import { parsePounds, vehicleTypes, vehicleConditions, type AdjustmentWhen, type PriceRule } from './tradeMarketplace'
import { supportsAdjustmentEditing, setAdjustmentWhen } from './tradeMarketplaceApplicability'

export type AdjustmentGroup = 'charges' | 'discounts'
export type AdjustmentDraft = {
    id: string; label: string; kind: '' | 'FIXED' | 'PERCENT'; pounds: string; percent: string
    minimumIncludes: '' | 'INCLUDED' | 'AFTER_MINIMUM'; when: AdjustmentWhen | null
}
const maxItems = 100, maxMoney = 2_147_483_647
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 200
const integer = (value: unknown, max: number): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= max
const fields = (value: object, keys: string[]) => Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key))

/** Refuse future/unsupported item shapes rather than rewrite fields this editor cannot represent. */
export function supportsAdjustmentAmounts(rule: PriceRule): boolean {
    if (!rule || typeof rule !== 'object' || !Array.isArray(rule.charges) || !Array.isArray(rule.discounts) ||
        [...rule.charges, ...rule.discounts].some(item => !item || typeof item !== 'object' || Array.isArray(item))) return false
    try { if (!supportsAdjustmentEditing(rule)) return false } catch { return false }
    return (['charges', 'discounts'] as const).every(group => {
        const items = rule[group]
        return items.length <= maxItems && new Set(items.map(item => item.id)).size === items.length && items.every(item => {
            if (!text(item.id) || !text(item.label)) return false
            if (group === 'charges') return fields(item, ['id', 'label', 'amountPence', 'minimumIncludes']) &&
                'amountPence' in item && integer(item.amountPence, maxMoney) && 'minimumIncludes' in item && typeof item.minimumIncludes === 'boolean'
            if (!('kind' in item)) return false
            return item.kind === 'FIXED' ? fields(item, ['id', 'label', 'kind', 'amountPence']) && integer(item.amountPence, maxMoney)
                : item.kind === 'PERCENT' && fields(item, ['id', 'label', 'kind', 'basisPoints']) && integer(item.basisPoints, 10000)
        })
    })
}
function editable(rule: PriceRule) {
    if (!supportsAdjustmentAmounts(rule)) throw new Error('These pricing adjustments cannot be edited here. Existing settings are preserved.')
}
export function blankAdjustmentDraft(rule: PriceRule, group: AdjustmentGroup): AdjustmentDraft {
    editable(rule)
    if (rule[group].length >= maxItems) throw new Error('A price can contain at most 100 charges and 100 discounts.')
    const prefix = group === 'charges' ? 'charge-' : 'discount-'
    let index = 1
    while (rule[group].some(item => item.id === prefix + index)) index++
    return { id: prefix + index, label: '', kind: group === 'charges' ? 'FIXED' : '', pounds: '', percent: '', minimumIncludes: '', when: null }
}
export function priceAdjustmentDraft(rule: PriceRule, group: AdjustmentGroup, id: string): AdjustmentDraft {
    editable(rule)
    const item = rule[group].find(value => value.id === id)
    if (!item) throw new Error('This adjustment no longer exists. Reload your draft.')
    return {
        id, label: item.label, kind: 'kind' in item ? item.kind : 'FIXED',
        pounds: 'amountPence' in item ? (item.amountPence / 100).toFixed(2) : '',
        percent: 'basisPoints' in item ? (item.basisPoints / 100).toFixed(2) : '',
        minimumIncludes: 'minimumIncludes' in item ? item.minimumIncludes ? 'INCLUDED' : 'AFTER_MINIMUM' : '',
        when: structuredClone(rule.adjustmentApplicability?.[group].find(binding => binding.id === id)?.when ?? null),
    }
}
function validateWhen(when: AdjustmentWhen | null, inspection: boolean): asserts when is AdjustmentWhen {
    if (!when || typeof when !== 'object') throw new Error('Choose when this adjustment applies.')
    if (when.kind === 'ALWAYS') {
        if (!fields(when, ['kind'])) throw new Error('Unsupported pricing condition.')
        return
    }
    if (when.kind !== 'MATCH' || Object.keys(when).some(key => !['kind', 'vehicleTypes', 'vehicleConditions'].includes(key)) ||
        (!when.vehicleTypes && !when.vehicleConditions)) throw new Error('Choose at least one vehicle type or condition.')
    for (const key of ['vehicleTypes', 'vehicleConditions'] as const) {
        const values = when[key], allowed: readonly string[] = key === 'vehicleTypes' ? vehicleTypes : vehicleConditions
        if (values !== undefined && (!Array.isArray(values) || !values.length || new Set(values).size !== values.length ||
            values.some(value => !allowed.includes(value)))) throw new Error('Choose valid vehicle types and conditions.')
    }
    if (inspection && when.vehicleConditions !== undefined) throw new Error('Inspection adjustments can use vehicle types or every booking, not vehicle conditions.')
}
/** Isolated draft -> explicit change. No implicit bindings for untouched legacy items. */
export function applyPriceAdjustment(rule: PriceRule, group: AdjustmentGroup, draft: AdjustmentDraft, replaceId: string | null = null, inspection = false): PriceRule {
    editable(rule)
    if (!text(draft.id) || !text(draft.label)) throw new Error('Enter an adjustment label of 1 to 200 characters.')
    if (replaceId !== null && (draft.id !== replaceId || !rule[group].some(item => item.id === replaceId))) throw new Error('This adjustment has changed. Reload your draft.')
    if (replaceId === null && (rule[group].length >= maxItems || rule[group].some(item => item.id === draft.id))) throw new Error('The adjustment limit or identifier conflicts with your current draft.')
    validateWhen(draft.when, inspection)
    const common = { id: draft.id, label: draft.label.trim() }
    let charge: PriceRule['charges'][number] | null = null, discount: PriceRule['discounts'][number] | null = null
    if (group === 'charges') {
        if (draft.kind !== 'FIXED' || !['INCLUDED', 'AFTER_MINIMUM'].includes(draft.minimumIncludes)) throw new Error('Choose whether this charge counts towards the minimum.')
        charge = { ...common, amountPence: parsePounds(draft.pounds), minimumIncludes: draft.minimumIncludes === 'INCLUDED' }
    } else if (draft.kind === 'FIXED') discount = { ...common, kind: 'FIXED', amountPence: parsePounds(draft.pounds) }
    else if (draft.kind === 'PERCENT') {
        let basisPoints: number
        try { basisPoints = parsePounds(draft.percent) }
        catch { throw new Error('Enter a discount percentage from 0 to 100 with up to two decimal places.') }
        if (basisPoints > 10000) throw new Error('Enter a discount percentage from 0 to 100 with up to two decimal places.')
        discount = { ...common, kind: 'PERCENT', basisPoints }
    } else throw new Error('Choose a fixed amount or percentage discount.')
    const next = structuredClone(rule)
    if (charge) next.charges = replaceId === null ? [...next.charges, charge] : next.charges.map(item => item.id === replaceId ? charge! : item)
    if (discount) next.discounts = replaceId === null ? [...next.discounts, discount] : next.discounts.map(item => item.id === replaceId ? discount! : item)
    return setAdjustmentWhen(next, group, draft.id, draft.when)
}
export function removePriceAdjustment(rule: PriceRule, group: AdjustmentGroup, id: string): PriceRule {
    editable(rule)
    if (!rule[group].some(item => item.id === id)) throw new Error('This adjustment no longer exists.')
    const next = structuredClone(rule)
    if (group === 'charges') next.charges = next.charges.filter(item => item.id !== id)
    else next.discounts = next.discounts.filter(item => item.id !== id)
    if (next.adjustmentApplicability) next.adjustmentApplicability[group] = next.adjustmentApplicability[group].filter(binding => binding.id !== id)
    return next
}
export function changeDiscountTiming(rule: PriceRule, timing: PriceRule['discountTiming']): PriceRule {
    editable(rule)
    if (!['BEFORE_MINIMUM', 'AFTER_MINIMUM'].includes(timing)) throw new Error('Choose when discounts are applied.')
    return { ...structuredClone(rule), discountTiming: timing }
}
