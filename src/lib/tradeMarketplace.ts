import { apiClient } from './apiClient'

export const serviceCategories = ['delivery', 'collection', 'recovery', 'inspection'] as const
export type ServiceCategory = typeof serviceCategories[number]
export const serviceLabels: Record<ServiceCategory, string> = { delivery: 'Vehicle delivery', collection: 'Vehicle collection', recovery: 'Vehicle recovery', inspection: 'Vehicle inspection' }
export const vehicleTypes = ['CAR', 'SUV', 'VAN', 'MOTORCYCLE', 'MOTORHOME', 'LIGHT_COMMERCIAL', 'OTHER'] as const
export type Coverage = { kind: 'UK_NATIONWIDE' } | { kind: 'POSTCODE_AREAS'; areas: string[] } | { kind: 'BASE_RADIUS'; miles: number }
export const vehicleConditions = ['RUNNING', 'NON_RUNNING', 'DAMAGED'] as const
export type VehicleCondition = typeof vehicleConditions[number]
export type TransportVehicleConditions = { version: 1; supported: VehicleCondition[] }
export const vehicleConditionLabels: Record<VehicleCondition, string> = { RUNNING: 'Running and driveable', NON_RUNNING: 'Non-running', DAMAGED: 'Damaged' }
export type AdjustmentWhen = { kind: 'ALWAYS' } | {
    kind: 'MATCH'; vehicleTypes?: (typeof vehicleTypes[number])[]; vehicleConditions?: (typeof vehicleConditions[number])[]
}
export type AdjustmentApplicability = { schemaVersion: 1; charges: { id: string; when: AdjustmentWhen }[]; discounts: { id: string; when: AdjustmentWhen }[] }
export type PriceRule = {
    version: string
    adjustmentApplicability?: AdjustmentApplicability
    model: { kind: 'MILEAGE'; pencePerMile: number } | { kind: 'FIXED'; pricePence: number } | { kind: 'HOURLY'; pencePerHour: number } | { kind: 'TIERED_MILEAGE'; tiers: { upToMiles: number | null; pencePerMile: number }[] } | { kind: 'BANDED_MILEAGE'; bands: { upToMiles: number | null; pencePerMile: number }[] }
    billableLegs: ('COLLECTION_TO_DESTINATION' | 'BASE_TO_COLLECTION' | 'DESTINATION_TO_BASE')[]
    basePence: number; minimumPence: number; discountTiming: 'BEFORE_MINIMUM' | 'AFTER_MINIMUM'
    charges: { id: string; label: string; amountPence: number; minimumIncludes: boolean }[]
    discounts: ({ id: string; label: string } & ({ kind: 'FIXED'; amountPence: number } | { kind: 'PERCENT'; basisPoints: number }))[]
    tax: { mode: 'NONE' } | { mode: 'INCLUSIVE' | 'EXCLUSIVE'; basisPoints: number }
}
export type TransportCategory = Exclude<ServiceCategory, 'inspection'>
export const transportOverrideFields = ['pricing', 'collectionCoverage', 'destinationCoverage', 'vehicleTypes', 'transportVehicleConditions', 'availability', 'description'] as const
export type TransportSettings = { defaults: OfferingConfiguration; overrides: Partial<Record<TransportCategory, Partial<Pick<OfferingConfiguration, typeof transportOverrideFields[number]>>>> }
export type OfferingConfiguration = {
    transportSettings?: TransportSettings
    transportVehicleConditions?: TransportVehicleConditions
    schemaVersion: 1; title: string; description: string; vehicleTypes: string[]
    collectionCoverage: Coverage | null; destinationCoverage: Coverage | null; pricing: PriceRule | null
    inspectionPackages: { id: string; name: string; description: string; includedChecks: string[]; durationMinutes: number; vehicleTypes: string[]; pricing: PriceRule }[]
    availability: { timeZone: 'Europe/London'; weekly: { day: number; startMinute: number; endMinute: number; capacity: number }[]; unavailableDates: string[]; bookingMode: 'INSTANT' | 'PROVIDER_CONFIRMED' } | null
}
export type OfferingRevision = { id: string; capabilityId: string; category: ServiceCategory; revision: number; configuration: OfferingConfiguration; missingFields: string[]; published: boolean }
export type Capability = { id: string; serviceType: string; status: string; verificationStatus?: string | null; verificationExpiresAt?: string | null }
export const marketplacePreparationEnabled = process.env.NEXT_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED === 'true'
// Separate from preparation. Keep absent until the entire replacement journey is accepted.
export const marketplaceExperienceEnabled = process.env.NEXT_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED === 'true'
export const money = (pence: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100)
export const coverageLabel = (value: Coverage | null) => !value ? 'Not configured' : value.kind === 'UK_NATIONWIDE' ? 'United Kingdom' : value.kind === 'BASE_RADIUS' ? `Within ${value.miles} miles of operating base` : value.areas.join(', ')
export function blankConfiguration(category: ServiceCategory): OfferingConfiguration {
    return { schemaVersion: 1, title: serviceLabels[category], description: '', vehicleTypes: [], collectionCoverage: null, destinationCoverage: null, pricing: null, inspectionPackages: [], availability: null }
}
/** Decimal text to minor units, without floating point multiplication. No blank => zero conversion. */
export function parsePounds(value: string): number {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('Enter a price in pounds with up to two decimal places.')
    const [whole, fraction = ''] = value.split('.')
    const pence = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
    if (!Number.isSafeInteger(pence) || pence > 2_147_483_647) throw new Error('The price is too large.')
    return pence
}
export async function loadOfferings() { return (await apiClient<{ data: OfferingRevision[] }>('/services/offerings/my')).data }
export async function saveOffering(capabilityId: string, category: ServiceCategory, expectedRevision: number, configuration: OfferingConfiguration) {
    return (await apiClient<{ data: OfferingRevision }>(`/services/capabilities/${encodeURIComponent(capabilityId)}/offerings/${category}`, { method: 'PUT', body: JSON.stringify({ expectedRevision, configuration }) })).data
}
/** Shared-account settled service jobs, never a category rating or self-reported total. */
export const completedJobsLabel = (value?: number | null) => Number.isSafeInteger(value) && value! >= 0
    ? value!.toLocaleString('en-GB') + ' completed paid service ' + (value === 1 ? 'job' : 'jobs')
    : 'Completed service count unavailable'
export type ProviderOffering = {
    customerServiceChargePercent?: 3;
    transportVehicleConditions?: TransportVehicleConditions
    coverageRequiresAddress?: boolean
    discoveryDistanceMiles?: number | null; discoveryRegion?: string | null; discoveryCounty?: string | null; discoveryDistrict?: string | null
    completedJobs?: number | null
    rating?: { average: number | null; count: number }
    id: string; category: ServiceCategory; businessUserId: string; businessId: string; businessName: string; logo: string | null; operatingArea: string | null; profileHref: string
    title: string; description: string; vehicleTypes: string[]; collectionCoverage: Coverage | null; destinationCoverage: Coverage | null; pricing: PriceRule | null
    inspectionPackages: OfferingConfiguration['inspectionPackages']; workingHours: NonNullable<OfferingConfiguration['availability']>['weekly']; timeZone: string; verified: boolean; instantBookingAvailable: boolean
}
export type PriceBreakdown = {
    currency: 'GBP'; pricingVersion: string; servicePence: number; basePence: number; minimumAdjustmentPence: number; minimumPence?: number;
    subtotalPence: number; tax: { mode: string }; taxPence: number; grossPence: number;
    customerChargePolicy?: 'CUSTOMER_SERVICE_3_V1'; supplierPricePence?: number; customerServiceChargePence?: number;
    platformFeePence: number; contractorPence: number; billableMillimetres: number;
    charges?: { id: string; label: string; amountPence: number; minimumIncludes: boolean }[];
    discounts?: { id: string; label: string; amountPence: number }[];
    discountPence?: number; discountTiming?: 'BEFORE_MINIMUM' | 'AFTER_MINIMUM';
}
export type Quotation = {
    id: string; expiresAt: string; precision?: 'POSTCODE_ESTIMATE' | 'ADDRESS_ESTIMATE'; routeMiles: number | null; attribution: string | null; message: string; bookingAvailable: false; reservationAvailable?: boolean
    price: PriceBreakdown
}
export async function findProviders(params: URLSearchParams) {
    return (await apiClient<{ data: { items: ProviderOffering[]; total: number; page: number; pageSize: number; discoveryAttribution?: string | null } }>(`/services/marketplace/providers?${params}`)).data
}

export function quotationErrorMessage(error: unknown): string {
    const message = error instanceof Error ? error.message : ''
    if (/too many requests|throttlerexception/i.test(message)) return 'You have requested several prices recently. Please wait a minute before trying again. No payment has been made.'
    return message || 'A reliable price could not be calculated. No booking or payment has been made.'
}

/** Reuse the postcode already entered; pasted full addresses still undergo server validation. */
export function addressWithPostcode(address: string, postcode: string): string {
    const text = address.trim()
    return /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i.test(text) ? text : `${text}, ${postcode}`
}

export type ComparisonRequest = DiscoveryFilters & {
    comparisonOrder?: 'price' | 'nearest' | 'earliest'
    comparisonVersion?: string
    category: ServiceCategory; collectionPostcode: string; destinationPostcode?: string;
    vehicleType: string; vehicleCondition?: string; preferredDate?: string; name?: string; page?: string
}
export type ComparisonItem = {
    window?: { date: string; startsAt: string; endsAt: string }
    provider: ProviderOffering; price: Quotation['price'];
    package: Pick<OfferingConfiguration['inspectionPackages'][number], 'id' | 'name' | 'description' | 'includedChecks' | 'durationMinutes'> | null
}
export type ComparisonResult = {
    comparisonOrder?: ComparisonRequest['comparisonOrder']
    comparisonVersion?: string
    unavailablePriceCount?: number
    discoveryAttribution?: string | null
    items: ComparisonItem[]; total: number; page: number; pageSize: number; expiresAt: string;
    routeMiles: number | null; attribution: string | null; message: string;
    details: { category: ServiceCategory; collectionPostcode: string; destinationPostcode: string | null; vehicleType: string; vehicleCondition: string | null; preferredDate: string | null }
}
export async function compareProviders(request: ComparisonRequest) {
    return (await apiClient<{ data: ComparisonResult }>('/services/marketplace/comparison', { method: 'POST', body: JSON.stringify(request) })).data
}
/** Only service inputs cross into the profile. Never carry a price or reservation. */
export function comparisonJourney(result: ComparisonResult, item: ComparisonItem): string {
    const params = new URLSearchParams()
    for (const key of ['collectionPostcode', 'destinationPostcode', 'vehicleType', 'vehicleCondition', 'preferredDate'] as const) {
        const value = result.details[key]
        if (value) params.set(key, value)
    }
    if (item.window) params.set('preferredDate', item.window.date)
    if (item.package) params.set('packageId', item.package.id)
    return params.toString()
}

/** Provider discovery reuses retail location; never carried into a booking quotation. */
export const discoveryKeys = ['nearPostcode', 'latitude', 'longitude', 'radiusMiles', 'region', 'county', 'sort'] as const
export type DiscoveryFilters = Partial<Record<typeof discoveryKeys[number], string>>
export const discoveryRegions = ['North East', 'North West', 'Yorkshire and The Humber', 'East Midlands', 'West Midlands', 'East of England', 'London', 'South East', 'South West', 'Scotland', 'Wales']
export const discoveryRadii = ['5', '10', '25', '50', '100', 'unlimited']
export function restoredDiscoveryFilters(query: URLSearchParams): DiscoveryFilters {
    const filters: DiscoveryFilters = Object.fromEntries(discoveryKeys.filter(key => query.has(key)).map(key => [key, query.get(key)!]))
    if (filters.nearPostcode || (filters.latitude && filters.longitude)) {
        // Older saved searches omitted alphabetical order. Keep their visible order.
        // Nearest is now automatic and should clear when the centre is removed.
        if (filters.sort === 'nearest') delete filters.sort
        else if (!filters.sort) filters.sort = 'name'
    }
    return filters
}
export function discoveryOrder(value: DiscoveryFilters) {
    const centre = value.nearPostcode?.trim() || (value.latitude?.trim() && value.longitude?.trim())
    return value.sort?.trim() || (centre ? 'nearest' : 'name')
}
export function discoveryParams(value: DiscoveryFilters): DiscoveryFilters {
    const params: DiscoveryFilters = {}
    for (const key of discoveryKeys) {
        const text = value[key]?.trim()
        if (text && !(key === 'radiusMiles' && text === 'unlimited')) params[key] = text
    }
    // Keep an explicit alphabetical choice when restoring a location search.
    if (discoveryOrder(value) === 'nearest') params.sort = 'nearest'
    else if (params.sort === 'name' && !params.nearPostcode && !params.latitude && !params.longitude) delete params.sort
    return params
}
export function discoveryLabel(provider: ProviderOffering): string {
    const distance = typeof provider.discoveryDistanceMiles === 'number' && Number.isFinite(provider.discoveryDistanceMiles)
        ? 'About ' + provider.discoveryDistanceMiles.toFixed(1) + ' miles from search location (straight line)' : ''
    return [distance, provider.discoveryDistrict || provider.discoveryCounty, provider.discoveryRegion].filter(Boolean).join(' · ')
}

export type PurchaseServiceSource = { listingId?: string; sourceAuctionId?: string; sourceOfferId?: string }
export type PurchaseServiceContext = PurchaseServiceSource & {
    listingId: string; vehicleRegistration: string; vehicleDetails: string;
    existingJob: { id: string; href: string } | null;
}
/** Read-only, authenticated purchase check. No job, quote, hold or payment is created. */
export async function purchaseServiceContext(category: ServiceCategory, source: PurchaseServiceSource): Promise<PurchaseServiceContext> {
    const params = new URLSearchParams({ category })
    for (const key of ['listingId', 'sourceAuctionId', 'sourceOfferId'] as const) if (source[key]) params.set(key, source[key]!)
    const value = (await apiClient<{ data: PurchaseServiceContext }>('/services/marketplace/purchases/context?' + params.toString())).data
    const uuid = (id: unknown) => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)
    if (!value || !uuid(value.listingId) || (!!value.sourceAuctionId === !!value.sourceOfferId) ||
        (value.sourceAuctionId && !uuid(value.sourceAuctionId)) || (value.sourceOfferId && !uuid(value.sourceOfferId)) ||
        (source.listingId && source.listingId !== value.listingId) || (source.sourceAuctionId && source.sourceAuctionId !== value.sourceAuctionId) ||
        (source.sourceOfferId && source.sourceOfferId !== value.sourceOfferId) || (category === 'inspection' && !value.sourceAuctionId) ||
        typeof value.vehicleRegistration !== 'string' || value.vehicleRegistration.length > 15 ||
        typeof value.vehicleDetails !== 'string' || value.vehicleDetails.length > 120 ||
        (value.existingJob !== null && (!value.existingJob || !uuid(value.existingJob.id) || value.existingJob.href !== '/services/jobs/' + value.existingJob.id)))
        throw new Error('Purchase details could not be verified. Reopen the purchase and try again.')
    return value
}


/** Personal-account bookmarks use the canonical DealerProfile id, never a service revision or employer scope. */
export type SavedProviders = { businessIds: string[] }
export type SavedProviderChange = { businessId: string; saved: boolean }
export const isSavedProviderId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
function requireSavedActor(expectedActorId: string) {
    if (!isSavedProviderId(expectedActorId)) throw new Error('Sign in to manage providers saved for your account.')
}
export async function loadSavedProviders(expectedActorId: string): Promise<SavedProviders> {
    requireSavedActor(expectedActorId)
    const data = (await apiClient<{ data: SavedProviders }>('/services/marketplace/saved-providers', { cache: 'no-store' })).data
    if (!data || !Array.isArray(data.businessIds) || data.businessIds.length > 500 || data.businessIds.some(id => !isSavedProviderId(id)) ||
        new Set(data.businessIds).size !== data.businessIds.length)
        throw new Error('Saved providers could not be verified. Refresh before changing them.')
    return { businessIds: [...data.businessIds] }
}
async function changeSavedProvider(businessId: string, expectedActorId: string, saved: boolean): Promise<SavedProviderChange> {
    requireSavedActor(expectedActorId)
    if (!isSavedProviderId(businessId)) throw new Error('This provider could not be verified.')
    const data = (await apiClient<{ data: SavedProviderChange }>('/services/marketplace/saved-providers/' + encodeURIComponent(businessId), {
        method: saved ? 'PUT' : 'DELETE', body: JSON.stringify({ expectedActorId }),
    })).data
    if (!data || data.businessId !== businessId || data.saved !== saved)
        throw new Error('The saved-provider update could not be confirmed. Refresh before changing it again.')
    return { businessId, saved }
}
export const saveProvider = (businessId: string, expectedActorId: string) => changeSavedProvider(businessId, expectedActorId, true)
export const removeSavedProvider = (businessId: string, expectedActorId: string) => changeSavedProvider(businessId, expectedActorId, false)
export async function findSavedProviders(params: URLSearchParams, expectedActorId: string): Promise<Awaited<ReturnType<typeof findProviders>>> {
    requireSavedActor(expectedActorId)
    return (await apiClient<{ data: Awaited<ReturnType<typeof findProviders>> }>('/services/marketplace/saved-providers/providers?' + params.toString(), { cache: 'no-store' })).data
}
export async function compareSavedProviders(request: ComparisonRequest, expectedActorId: string): Promise<ComparisonResult> {
    requireSavedActor(expectedActorId)
    return (await apiClient<{ data: ComparisonResult }>('/services/marketplace/saved-providers/comparison', { method: 'POST', body: JSON.stringify(request) })).data
}


export const providerFeeAcceptanceEnabled = process.env.NEXT_PUBLIC_TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED === 'true'
export type ProviderFeeReceipt = { id: string; policyVersion: string; documentSha256: string; acceptedAt: string; channel: 'WEB' | 'NATIVE' }
export type ProviderFeeDisclosure = { version: string; sha256: string; text: string; expectedActorId: string; acceptance: ProviderFeeReceipt | null; settlementActivated: false }
function checkedFeeReceipt(value: unknown, document: Pick<ProviderFeeDisclosure, 'version' | 'sha256'>): ProviderFeeReceipt {
    const row = value as ProviderFeeReceipt
    if (!row || typeof row.id !== 'string' || !/^[0-9a-f-]{36}$/.test(row.id) ||
        row.policyVersion !== document.version || row.documentSha256 !== document.sha256 ||
        typeof row.acceptedAt !== 'string' || !Number.isFinite(Date.parse(row.acceptedAt)) || !['WEB', 'NATIVE'].includes(row.channel))
        throw Error('Fee acceptance could not be verified. Reload before continuing.')
    return { id: row.id, policyVersion: row.policyVersion, documentSha256: row.documentSha256, acceptedAt: row.acceptedAt, channel: row.channel }
}
export function checkedFeeDisclosure(value: unknown, expectedActorId: string): ProviderFeeDisclosure {
    const row = value as ProviderFeeDisclosure
    if (!row || !expectedActorId || row.expectedActorId !== expectedActorId ||
        row.version !== 'provider-fees-2026-12-05-v3' || typeof row.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.sha256) ||
        typeof row.text !== 'string' || !row.text.trim() || row.text.length > 16384 ||
        row.settlementActivated !== false || row.acceptance === undefined)
        throw Error('The current account or fee disclosure could not be verified. Reload before accepting.')
    return { version: row.version, sha256: row.sha256, text: row.text, expectedActorId, settlementActivated: false,
        acceptance: row.acceptance === null ? null : checkedFeeReceipt(row.acceptance, row) }
}
export async function loadProviderFeeDisclosure(expectedActorId: string): Promise<ProviderFeeDisclosure> {
    const response = await apiClient<{ data: unknown }>('/services/provider-fees', { cache: 'no-store' })
    return checkedFeeDisclosure(response.data, expectedActorId)
}
export async function acceptProviderFeeDisclosure(document: ProviderFeeDisclosure, expectedActorId: string, channel: 'WEB' | 'NATIVE'): Promise<ProviderFeeReceipt> {
    const current = checkedFeeDisclosure(document, expectedActorId)
    if (channel !== 'WEB' && channel !== 'NATIVE') throw Error('Invalid fee acceptance channel.')
    const response = await apiClient<{ data: unknown }>('/services/provider-fees/acceptance', {
        method: 'PUT', body: JSON.stringify({ expectedActorId, version: current.version, sha256: current.sha256, accepted: true, channel }),
    })
    return checkedFeeReceipt(response.data, current)
}
