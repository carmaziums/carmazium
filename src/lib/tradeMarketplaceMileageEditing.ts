import { parsePounds, type PriceRule } from './tradeMarketplace'

export type MileageModelKind = 'TIERED_MILEAGE' | 'BANDED_MILEAGE'
export type MileageModel = Extract<PriceRule['model'], { kind: MileageModelKind }>
export type MileageRowDraft = { upToMiles: string | null; poundsPerMile: string }
const maximumPence = 2_147_483_647
const exactKeys = (value: object, keys: string[]) => Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key))
const validPence = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximumPence

export function blankMileageDraft(): MileageRowDraft[] {
    return [{ upToMiles: null, poundsPerMile: '' }]
}
export function mileageDraftFromModel(model: MileageModel): MileageRowDraft[] {
    const rows = model.kind === 'TIERED_MILEAGE' ? model.tiers : model.bands
    return rows.map(row => ({ upToMiles: row.upToMiles === null ? null : String(row.upToMiles), poundsPerMile: (row.pencePerMile / 100).toFixed(2) }))
}
/** Mirrors the accepted backend schedule contract; no client price calculation. */
export function parseMileageDraft(kind: MileageModelKind, rows: MileageRowDraft[]): MileageModel {
    if (!['TIERED_MILEAGE', 'BANDED_MILEAGE'].includes(kind)) throw new Error('Choose a distance pricing method.')
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100) throw new Error('Use between 1 and 100 distance rates.')
    let previous = 0
    const values = rows.map((row, index) => {
        let upToMiles: number | null = null
        if (row.upToMiles === null) {
            if (index !== rows.length - 1) throw new Error('Only the last distance rate can cover all remaining miles.')
        } else {
            if (!/^\d+$/.test(row.upToMiles)) throw new Error('Enter whole miles for each distance limit.')
            upToMiles = Number(row.upToMiles)
            if (!Number.isSafeInteger(upToMiles) || upToMiles <= previous || upToMiles > 50_000) throw new Error('Distance limits must increase and be between 1 and 50,000 miles.')
            previous = upToMiles
        }
        let pencePerMile: number
        try { pencePerMile = parsePounds(row.poundsPerMile) } catch { throw new Error('Enter each rate in pounds with up to two decimal places.') }
        if (!validPence(pencePerMile)) throw new Error('Enter a rate within the supported price range.')
        return { upToMiles, pencePerMile }
    })
    if (values[values.length - 1].upToMiles !== null) throw new Error('The last distance rate must cover all remaining miles.')
    return kind === 'TIERED_MILEAGE' ? { kind, tiers: values } : { kind, bands: values }
}
/** Unknown model fields remain read-only instead of being erased on a save. */
export function supportsEditablePricingModel(model: PriceRule['model']): boolean {
    if (!model || typeof model !== 'object') return false
    if (model.kind === 'FIXED') return exactKeys(model, ['kind', 'pricePence']) && validPence(model.pricePence)
    if (model.kind === 'MILEAGE') return exactKeys(model, ['kind', 'pencePerMile']) && validPence(model.pencePerMile)
    if (model.kind !== 'TIERED_MILEAGE' && model.kind !== 'BANDED_MILEAGE') return false
    const key = model.kind === 'TIERED_MILEAGE' ? 'tiers' : 'bands'
    if (!exactKeys(model, ['kind', key])) return false
    const rows = model.kind === 'TIERED_MILEAGE' ? model.tiers : model.bands
    if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || !exactKeys(row, ['upToMiles', 'pencePerMile']) || !validPence(row.pencePerMile) || (row.upToMiles !== null && !Number.isSafeInteger(row.upToMiles)))) return false
    try { parseMileageDraft(model.kind, mileageDraftFromModel(model)); return true } catch { return false }
}

export type BillableLeg = PriceRule['billableLegs'][number]
export const billableLegChoices = [
    { value: 'BASE_TO_COLLECTION', label: 'Operating base to collection' },
    { value: 'COLLECTION_TO_DESTINATION', label: 'Collection to destination' },
    { value: 'DESTINATION_TO_BASE', label: 'Destination to operating base' },
] as const
/** Every chosen road leg is counted once. Never infer a customer leg or remove duplicates. */
export function parseBillableLegs(legs: readonly unknown[]): BillableLeg[] {
    if (!Array.isArray(legs) || legs.length < 1 || legs.length > 3 ||
        new Set(legs).size !== legs.length || legs.some(leg => !billableLegChoices.some(choice => choice.value === leg))) {
        throw new Error('Choose at least one journey part, with each part selected only once.')
    }
    return [...legs] as BillableLeg[]
}
export function supportsEditableBillableLegs(rule: Pick<PriceRule, 'model' | 'billableLegs'>): boolean {
    if (!rule || typeof rule !== 'object' || !supportsEditablePricingModel(rule.model) || !Array.isArray(rule.billableLegs)) return false
    if (rule.model.kind === 'FIXED') return rule.billableLegs.length === 0
    try { parseBillableLegs(rule.billableLegs); return true } catch { return false }
}
/** Changes only the selected legs; callers keep incomplete choices in a separate draft. */
export function setBillableLegs(rule: PriceRule, legs: readonly BillableLeg[]): PriceRule {
    if (!supportsEditableBillableLegs(rule) || rule.model.kind === 'FIXED') throw new Error('These journey parts cannot be edited here. Existing settings are preserved.')
    return { ...structuredClone(rule), billableLegs: parseBillableLegs(legs) }
}
/** A fixed replacement intentionally clears legs; a mileage replacement never supplies a hidden default. */
export function replacePricingModel(rule: PriceRule, model: PriceRule['model'], mileageLegs?: readonly BillableLeg[]): PriceRule {
    if (!supportsEditableBillableLegs(rule) || !supportsEditablePricingModel(model)) throw new Error('This pricing method cannot be edited here. Existing settings are preserved.')
    const billableLegs = model.kind === 'FIXED' ? [] : parseBillableLegs(mileageLegs ?? (rule.model.kind === 'FIXED' ? [] : rule.billableLegs))
    return { ...structuredClone(rule), model: structuredClone(model), billableLegs }
}
