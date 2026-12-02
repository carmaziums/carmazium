import type { OfferingConfiguration, PriceRule, ServiceCategory } from './tradeMarketplace'

/** Copies configuration only; never copies identity, approval, publication or revision. */
export function copyTransportSettings(source: OfferingConfiguration, target: ServiceCategory, title: string): OfferingConfiguration {
    if (target === 'inspection' || source.inspectionPackages.length) throw new Error('Only transport settings can be copied between transport services.')
    return { schemaVersion: 1, title, description: source.description, vehicleTypes: [...source.vehicleTypes], collectionCoverage: structuredClone(source.collectionCoverage), destinationCoverage: structuredClone(source.destinationCoverage), availability: structuredClone(source.availability), inspectionPackages: [], pricing: source.pricing ? { ...structuredClone(source.pricing), version: 'draft' } : null }
}

export function applyWorkingHours(weekly: NonNullable<OfferingConfiguration['availability']>['weekly'], selectedDays: number[], startMinute: number, endMinute: number, capacity: number) {
    if (!selectedDays.length || selectedDays.some(d => !Number.isInteger(d) || d < 0 || d > 6) || !Number.isInteger(startMinute) || !Number.isInteger(endMinute) || startMinute < 0 || endMinute > 1440 || endMinute <= startMinute || !Number.isInteger(capacity) || capacity < 1 || capacity > 100) throw new Error('Choose days, valid start and end times, and a capacity from 1 to 100.')
    // Explicit replacement avoids accidentally doubling capacity or overlapping windows.
    return [...weekly.filter(s => !selectedDays.includes(s.day)), ...[...new Set(selectedDays)].map(day => ({ day, startMinute, endMinute, capacity }))].sort((a, b) => a.day - b.day || a.startMinute - b.startMinute)
}

/** Illustrative only. Authoritative customer quotations always come from the server. */
export function previewSimplePrice(rule: PriceRule, miles: number) {
    if (!Number.isSafeInteger(miles) || miles < 0 || miles > 10000 || !['FIXED', 'MILEAGE'].includes(rule.model.kind) || rule.charges.length || rule.discounts.length || rule.billableLegs.some(l => l !== 'COLLECTION_TO_DESTINATION')) return null
    const halfUp = (n: bigint, d: bigint) => (n + d / BigInt(2)) / d
    const service = rule.model.kind === 'MILEAGE' ? BigInt(rule.model.pencePerMile) * BigInt(miles) : rule.model.kind === 'FIXED' ? BigInt(rule.model.pricePence) : BigInt(0)
    const sum = service + BigInt(rule.basePence)
    const subtotal = sum > BigInt(rule.minimumPence) ? sum : BigInt(rule.minimumPence)
    const gross = rule.tax.mode === 'EXCLUSIVE' ? subtotal + halfUp(subtotal * BigInt(rule.tax.basisPoints), BigInt(10000)) : subtotal
    if (gross > BigInt(2147483647)) return null
    const fee = halfUp(gross * BigInt(9), BigInt(100))
    return { grossPence: Number(gross), platformFeePence: Number(fee), contractorPence: Number(gross - fee) }
}

/** Adopt legacy per-service settings without silently replacing existing differences. */
export function transportSettingsFromRows(rows: { category: ServiceCategory; configuration: OfferingConfiguration }[], fallback: OfferingConfiguration): import('./tradeMarketplace').TransportSettings {
    const anchor = rows.find(r => r.category === 'delivery')?.configuration
    if (anchor?.transportSettings) return structuredClone(anchor.transportSettings)
    const defaults = copyTransportSettings(anchor || rows.find(r => r.category !== 'inspection')?.configuration || fallback, 'delivery', 'Vehicle transportation')
    const fields = ['pricing', 'collectionCoverage', 'destinationCoverage', 'vehicleTypes', 'availability', 'description'] as const
    const overrides: import('./tradeMarketplace').TransportSettings['overrides'] = {}
    for (const row of rows) {
        if (row.category === 'inspection') continue
        const own = copyTransportSettings(row.configuration, row.category, row.configuration.title)
        const different = fields.filter(k => JSON.stringify(own[k]) !== JSON.stringify(defaults[k]))
        if (different.length) overrides[row.category] = Object.fromEntries(different.map(k => [k, own[k]]))
    }
    return { defaults, overrides }
}
