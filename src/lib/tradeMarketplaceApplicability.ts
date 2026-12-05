import { vehicleTypes, vehicleConditions, type AdjustmentWhen, type PriceRule } from './tradeMarketplace'
import { supportsEditablePricingModel } from './tradeMarketplaceMileageEditing'

/** The editor never rewrites a condition shape it cannot represent. */
export function supportsAdjustmentEditing(rule: PriceRule): boolean {
    if (!supportsEditablePricingModel(rule.model) || rule.billableLegs.some(leg => leg !== 'COLLECTION_TO_DESTINATION')) return false
    const policy = rule.adjustmentApplicability
    if (policy === undefined) return true
    if (!policy || policy.schemaVersion !== 1 || Object.keys(policy).some(key => !['schemaVersion', 'charges', 'discounts'].includes(key))) return false
    return (['charges', 'discounts'] as const).every(group => {
        if (!Array.isArray(policy[group])) return false
        const ids = new Set<string>()
        return policy[group].every(binding => {
            if (!binding || Object.keys(binding).some(key => !['id', 'when'].includes(key)) || ids.has(binding.id) || !rule[group].some(item => item.id === binding.id)) return false
            ids.add(binding.id)
            const when = binding.when
            if (!when || typeof when !== 'object') return false
            if (when.kind === 'ALWAYS') return Object.keys(when).length === 1
            if (when.kind !== 'MATCH' || Object.keys(when).some(key => !['kind', 'vehicleTypes', 'vehicleConditions'].includes(key))) return false
            return (['vehicleTypes', 'vehicleConditions'] as const).every(key => {
                const values = when[key], allowed: readonly string[] = key === 'vehicleTypes' ? vehicleTypes : vehicleConditions
                // Empty local selections stay editable, but form validation blocks saving them.
                return values === undefined || (Array.isArray(values) && new Set(values).size === values.length && values.every(value => allowed.includes(value)))
            })
        })
    })
}

export function setAdjustmentWhen(rule: PriceRule, group: 'charges' | 'discounts', id: string, when: AdjustmentWhen | null): PriceRule {
    if (!supportsAdjustmentEditing(rule) || !rule[group].some(item => item.id === id)) throw new Error('This pricing condition cannot be edited here.')
    const policy = rule.adjustmentApplicability ?? { schemaVersion: 1 as const, charges: [], discounts: [] }
    const bindings = policy[group].filter(binding => binding.id !== id)
    if (when) bindings.push({ id, when: structuredClone(when) })
    return { ...rule, adjustmentApplicability: { ...policy, [group]: bindings } }
}
