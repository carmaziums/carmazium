import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { requireUkPostcode, normaliseUkPostcode } from './service-validation';
import { requireMarketplaceAddress, resolvedAddressMatchesPostcode } from './marketplace-address';

type HttpClient = { get: (url: string, config: { params: Record<string, string>; timeout: number; maxRedirects: number }) => Promise<{ data: any }> };
const UNVERIFIED_ADDRESS = 'The full address could not be verified to a UK property. Check the building, street and postcode before booking.';

/** Existing Google integration; opt-in only. No retries or persistent cache.
 * Postcode estimate: one matrix element. Full-address estimate: at most two
 * geocodes plus one matrix element, with identical endpoints resolved once.
 * API enablement, quotas and route-snapshot retention remain release gates.
 */
export class MarketplaceRoadRouting {
    constructor(private readonly http: HttpClient, private readonly config: {
        enabled: boolean; googleMapsApiKey?: string;
    }) {}

    private enabled() {
        if (!this.config.enabled || !this.config.googleMapsApiKey) {
            throw new ServiceUnavailableException('Automatic road quotations are not yet available. No payment has been requested.');
        }
    }

    private async request(endpoint: 'geocode' | 'distancematrix', params: Record<string, string>) {
        this.enabled();
        try {
            const { data } = await this.http.get(`https://maps.googleapis.com/maps/api/${endpoint}/json`, {
                params: { ...params, key: this.config.googleMapsApiKey! },
                timeout: 5000, maxRedirects: 0,
            });
            return data;
        } catch {
            // Axios errors contain private addresses and API keys. Never log/return them.
            throw new ServiceUnavailableException('The road route could not be verified. Please try again before booking.');
        }
    }

    /** Keep provider-derived place IDs/coordinates in request memory only.
     * A postcode/locality centroid or a partial match is not a property address.
     */
    private async propertyPlace(address: string, postcode: string): Promise<string> {
        const data = await this.request('geocode', { address, components: 'country:GB', language: 'en', region: 'uk' });
        if (data?.status === 'ZERO_RESULTS') throw new BadRequestException(UNVERIFIED_ADDRESS);
        if (data?.status !== 'OK') throw new ServiceUnavailableException('The address verification service is unavailable.');
        if (!Array.isArray(data.results) || data.results.length !== 1) throw new BadRequestException(UNVERIFIED_ADDRESS);
        const result = data.results[0];
        const components = result?.address_components;
        const component = (type: string) => Array.isArray(components)
            ? components.filter((c: any) => Array.isArray(c?.types) && c.types.includes(type)) : [];
        const countries = component('country'), postcodes = component('postal_code');
        const point = result?.geometry?.location;
        if ((result?.partial_match !== undefined && result.partial_match !== false) ||
            !Array.isArray(result?.types) || !result.types.some((t: string) => ['street_address', 'premise', 'subpremise'].includes(t)) ||
            !['ROOFTOP', 'RANGE_INTERPOLATED'].includes(result?.geometry?.location_type) ||
            !point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng) || Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180 ||
            countries.length !== 1 || countries[0].short_name !== 'GB' ||
            postcodes.length !== 1 || normaliseUkPostcode(postcodes[0].long_name) !== postcode ||
            typeof result?.place_id !== 'string' || !/^[A-Za-z0-9_-]{1,300}$/.test(result.place_id)) {
            throw new BadRequestException(UNVERIFIED_ADDRESS);
        }
        return result.place_id;
    }

    /** Inspection has one property and no road leg. Do not retain geocoder content. */
    async verifyAddress(postcode: string, address: string) {
        const normalized = requireUkPostcode(postcode, 'Vehicle location postcode');
        const fullAddress = requireMarketplaceAddress(address, normalized, 'Vehicle location address');
        await this.propertyPlace(fullAddress, normalized);
        return { attribution: 'Address verification by Google Maps' };
    }

    async postcodeRoute(collectionPostcode: string, destinationPostcode: string) {
        return this.route(collectionPostcode, destinationPostcode);
    }

    async addressRoute(collectionPostcode: string, destinationPostcode: string, collectionAddress: string, destinationAddress: string) {
        // Validate BOTH inputs before any potentially billable network request.
        return this.route(collectionPostcode, destinationPostcode, {
            collection: requireMarketplaceAddress(collectionAddress, collectionPostcode, 'Collection address'),
            destination: requireMarketplaceAddress(destinationAddress, destinationPostcode, 'Destination address'),
        });
    }

    private async route(collectionPostcode: string, destinationPostcode: string, addresses?: { collection: string; destination: string }) {
        const collection = requireUkPostcode(collectionPostcode, 'Collection postcode');
        const destination = requireUkPostcode(destinationPostcode, 'Destination postcode');
        this.enabled();
        let origins = `${collection}, UK`, destinations = `${destination}, UK`;
        if (addresses) {
            const from = await this.propertyPlace(addresses.collection, collection);
            const sameAddress = collection === destination && addresses.collection.toUpperCase() === addresses.destination.toUpperCase();
            const to = sameAddress ? from : await this.propertyPlace(addresses.destination, destination);
            origins = `place_id:${from}`; destinations = `place_id:${to}`;
        }
        const data = await this.request('distancematrix', {
            origins, destinations, mode: 'driving', units: 'imperial', language: 'en', region: 'uk',
        });
        if (data?.status !== 'OK') throw new ServiceUnavailableException('The road routing service is unavailable.');
        // A single journey must return exactly one origin, destination and element.
        // Check postcode estimates too: geocoder corrections must not silently price another place.
        if (!Array.isArray(data.origin_addresses) || data.origin_addresses.length !== 1 ||
            !Array.isArray(data.destination_addresses) || data.destination_addresses.length !== 1 ||
            !Array.isArray(data.rows) || data.rows.length !== 1 ||
            !Array.isArray(data.rows[0]?.elements) || data.rows[0].elements.length !== 1 ||
            !resolvedAddressMatchesPostcode(data.origin_addresses[0], collection) ||
            !resolvedAddressMatchesPostcode(data.destination_addresses[0], destination) ||
            !/[,\s](?:UK|United Kingdom)\s*$/i.test(data.origin_addresses[0]) ||
            !/[,\s](?:UK|United Kingdom)\s*$/i.test(data.destination_addresses[0])) {
            throw new ServiceUnavailableException('The route could not confirm both UK postcodes. Check the addresses and try again. No booking or payment has been made.');
        }
        const element = data.rows[0].elements[0];
        if (element?.status !== 'OK') throw new BadRequestException('No supported driving route was found for those postcodes.');
        const metres = element.distance?.value;
        if (!Number.isSafeInteger(metres) || metres < 0 || metres > 100_000_000) {
            throw new ServiceUnavailableException('The road routing service returned an invalid distance.');
        }
        return { collectionPostcode: collection, destinationPostcode: destination,
            distanceMillimetres: metres * 1000, source: 'GOOGLE_DISTANCE_MATRIX' as const,
            attribution: 'Google Maps', precision: addresses ? 'ADDRESS_ESTIMATE' as const : 'POSTCODE_ESTIMATE' as const };
    }
}
