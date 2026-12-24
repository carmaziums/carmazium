import type { OfferingConfiguration, PriceRule, ServiceCategory, TransportSettings, VehicleCondition } from './tradeMarketplace'

/** Absence is the legacy running-only declaration. Unknown data is never widened. */
export function readTransportVehicleConditions(value: unknown): VehicleCondition[] | null {
    if (value === undefined) return ['RUNNING']
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const object = value as Record<string, unknown>
    if (Object.keys(object).length !== 2 || object.version !== 1 || !Array.isArray(object.supported) ||
        !object.supported.length || object.supported.length > 3 || new Set(object.supported).size !== object.supported.length ||
        object.supported.some(condition => !['RUNNING', 'NON_RUNNING', 'DAMAGED'].includes(condition))) return null
    return [...object.supported] as VehicleCondition[]
}
export function transportConditionSettingsEditable(settings: TransportSettings): boolean {
    return readTransportVehicleConditions(settings.defaults.transportVehicleConditions) !== null &&
        Object.values(settings.overrides).every(override => !override || readTransportVehicleConditions(override.transportVehicleConditions) !== null)
}

/** Copies configuration only; never copies identity, approval, publication or revision. */
export function copyTransportSettings(source: OfferingConfiguration, target: ServiceCategory, title: string): OfferingConfiguration {
    if (target === 'inspection' || source.inspectionPackages.length) throw new Error('Only transport settings can be copied between transport services.')
    return { schemaVersion: 1, title, description: source.description, vehicleTypes: [...source.vehicleTypes], ...(source.transportVehicleConditions === undefined ? {} : { transportVehicleConditions: structuredClone(source.transportVehicleConditions) }), collectionCoverage: structuredClone(source.collectionCoverage), destinationCoverage: structuredClone(source.destinationCoverage), availability: structuredClone(source.availability), inspectionPackages: [], pricing: source.pricing ? { ...structuredClone(source.pricing), version: 'draft' } : null }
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

/** Illustration for future bookings only. The server owns the accepted quotation. */
export function previewCustomerPricing(rule: PriceRule, miles: number) {
    const service = previewSimplePrice(rule, miles)
    if (!service || service.grossPence < 0) return null
    const charge = Number((BigInt(service.grossPence) * BigInt(3) + BigInt(50)) / BigInt(100))
    const total = service.grossPence + charge
    if (total > 2147483647) return null
    return { ...service, customerServiceChargePence: charge, customerTotalPence: total }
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
        const ownConditions = readTransportVehicleConditions(own.transportVehicleConditions)
        const sharedConditions = readTransportVehicleConditions(defaults.transportVehicleConditions)
        const conditionDifference = ownConditions && sharedConditions
            ? JSON.stringify([...ownConditions].sort()) !== JSON.stringify([...sharedConditions].sort())
            : JSON.stringify(own.transportVehicleConditions) !== JSON.stringify(defaults.transportVehicleConditions)
        if (different.length || conditionDifference) overrides[row.category] = {
            ...Object.fromEntries(different.map(k => [k, own[k]])),
            // Undefined would disappear over JSON and inherit broader shared support.
            ...(conditionDifference ? { transportVehicleConditions: structuredClone(own.transportVehicleConditions === undefined ? { version: 1 as const, supported: ['RUNNING'] as VehicleCondition[] } : own.transportVehicleConditions) } : {}),
        }
    }
    return { defaults, overrides }
}
