/** Navigation hints only. The booking API checks listing access and canonical identity. */
export type MarketplaceVehicle = { sourceAuctionId?: string; sourceOfferId?: string; listingId?: string; vehicleRegistration?: string; vehicleDetails?: string }
type Params = Pick<URLSearchParams, 'get'>
export function marketplaceVehicle(params: Params): MarketplaceVehicle {
    const field = (key: string, max: number) => params.get(key)?.trim().slice(0, max) || undefined
    const listingId = field('listingId', 36)
    if (!listingId) return {}
    const year = field('year', 4)
    const validYear = year && /^\d{4}$/.test(year) && Number(year) >= 1900 && Number(year) <= 2100 ? year : undefined
    return {
        listingId,
        sourceAuctionId: field('sourceAuctionId', 36), sourceOfferId: field('sourceOfferId', 36),
        vehicleRegistration: field('registration', 15)?.toUpperCase().replace(/\s+/g, ''),
        vehicleDetails: field('vehicleTitle', 120) || [field('make', 60), field('model', 60), validYear].filter(Boolean).join(' ') || undefined,
    }
}
/** Keep only service inputs and bounded vehicle context in a provider handoff. */
export function marketplaceVehicleJourney(journey: string, vehicle: MarketplaceVehicle): string {
    const source = new URLSearchParams(journey), result = new URLSearchParams()
    for (const key of ['collectionPostcode', 'destinationPostcode', 'vehicleType', 'vehicleCondition', 'preferredDate', 'packageId']) {
        const value = source.get(key)?.trim()
        if (value && value.length <= 80) result.set(key, value)
    }
    if (vehicle.listingId) {
        result.set('listingId', vehicle.listingId.slice(0, 36))
        if (vehicle.sourceAuctionId) result.set('sourceAuctionId', vehicle.sourceAuctionId.slice(0, 36))
        if (vehicle.sourceOfferId) result.set('sourceOfferId', vehicle.sourceOfferId.slice(0, 36))
        if (vehicle.vehicleRegistration) result.set('registration', vehicle.vehicleRegistration.slice(0, 15))
        if (vehicle.vehicleDetails) result.set('vehicleTitle', vehicle.vehicleDetails.slice(0, 120))
    }
    return result.toString()
}
