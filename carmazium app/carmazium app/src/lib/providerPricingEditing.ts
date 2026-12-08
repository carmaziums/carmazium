import { type PriceRule, type TransportSettings, type OfferingConfiguration } from './tradeMarketplace';
import { supportsAdjustmentEditing } from './tradeMarketplaceApplicability';
export function editableNativePrice(rule: PriceRule | null): rule is PriceRule {
    if (!rule || !rule.model || !Array.isArray(rule.billableLegs) || !Array.isArray(rule.charges) || !Array.isArray(rule.discounts)
        || !rule.tax || !['NONE', 'INCLUSIVE', 'EXCLUSIVE'].includes(rule.tax.mode)
        || !Number.isSafeInteger(rule.basePence) || !Number.isSafeInteger(rule.minimumPence)) return false;
    try { return supportsAdjustmentEditing(rule); } catch { return false; }
}
export function pricingConditionsComplete(rule: PriceRule | null): boolean {
    if (!rule || !rule.adjustmentApplicability || !editableNativePrice(rule)) return true;
    const policy = rule.adjustmentApplicability;
    return (['charges', 'discounts'] as const).every(group => policy[group].length === rule[group].length && rule[group].every(item => {
        const when = policy[group].find(binding => binding.id === item.id)?.when;
        return when?.kind === 'ALWAYS' || (when?.kind === 'MATCH' && !!(when.vehicleTypes?.length || when.vehicleConditions?.length));
    }));
}
export function transportConditionsComplete(settings: TransportSettings): boolean {
    return pricingConditionsComplete(settings.defaults.pricing) && Object.values(settings.overrides).every(override => !override || pricingConditionsComplete(override.pricing ?? null));
}
export function inspectionConditionsComplete(config: OfferingConfiguration): boolean {
    return config.inspectionPackages.every(pkg => pricingConditionsComplete(pkg.pricing));
}
