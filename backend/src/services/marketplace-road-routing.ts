import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { requireUkPostcode, normaliseUkPostcode } from './service-validation';
import { requireMarketplaceAddress, resolvedAddressMatchesPostcode } from './marketplace-address';

type HttpClient = { post?: (url: string, body: Record<string, unknown>, config: { headers: Record<string, string>; timeout: number; maxRedirects: number }) => Promise<{ data: any }>; get: (url: string, config: { params: Record<string, string>; timeout: number; maxRedirects: number }) => Promise<{ data: any }> };
const UNVERIFIED_ADDRESS = 'The full address could not be verified to a UK property. Check the building, street and postcode before booking.';

/** Existing Google integration; opt-in only. No retries or persistent cache.
 * Postcode estimate: one matrix element. Full-address estimate: at most two
 * geocodes plus one matrix element, with identical endpoints resolved once.
 * Explicit ROUTES mode uses up to two checked geocodes plus one computeRoutes call
 * for either precision. Unconfigured mode preserves the existing legacy adapter.
 * API enablement and route-snapshot retention remain release gates. The application
 * supplies a shared quota hook; direct adapters can supply isolated test budgets.
 */
export class MarketplaceRoadRouting {
    constructor(private readonly http: HttpClient, private readonly config: {
        enabled: boolean; googleMapsApiKey?: string; routingApi?: string;
    }, private readonly budget?: { consume(): Promise<void> }) {}

    private enabled() {
        if (this.config.routingApi && !['DISTANCE_MATRIX', 'ROUTES'].includes(this.config.routingApi)) {
            throw new ServiceUnavailableException('The road routing service configuration is unavailable.');
        }
        if (!this.config.enabled || !this.config.googleMapsApiKey) {
            throw new ServiceUnavailableException('Automatic road quotations are not yet available. No payment has been requested.');
        }
    }

    private async request(endpoint: 'geocode' | 'distancematrix', params: Record<string, string>) {
        this.enabled();
        await this.budget?.consume();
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
    private async propertyPlace(address: string, postcode: string, propertyRequired = true): Promise<string> {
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
            !Array.isArray(result?.types) || !(propertyRequired
                ? result.types.some((t: string) => ['street_address', 'premise', 'subpremise'].includes(t))
                : result.types.includes('postal_code')) ||
            !(propertyRequired ? ['ROOFTOP', 'RANGE_INTERPOLATED'] : ['ROOFTOP', 'RANGE_INTERPOLATED', 'GEOMETRIC_CENTER', 'APPROXIMATE']).includes(result?.geometry?.location_type) ||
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

    /** Current Routes API; never retries against the legacy API or substitutes distance.
     * Both endpoints are geocoded and checked before routing by verified place ID.
     * Traffic-unaware DRIVE and a narrow field mask avoid premium route features.
     */
    private async currentRoute(collection: string, destination: string, addresses?: { collection: string; destination: string }) {
        if (!this.http.post) throw new ServiceUnavailableException('The road routing service is unavailable.');
        const fromInput = addresses?.collection ?? collection + ', UK';
        const toInput = addresses?.destination ?? destination + ', UK';
        const from = await this.propertyPlace(fromInput, collection, !!addresses);
        const same = collection === destination && fromInput.toUpperCase() === toInput.toUpperCase();
        const to = same ? from : await this.propertyPlace(toInput, destination, !!addresses);
        let data: any;
        await this.budget?.consume();
        try {
            ({ data } = await this.http.post('https://routes.googleapis.com/directions/v2:computeRoutes', {
                origin: { placeId: from }, destination: { placeId: to }, travelMode: 'DRIVE',
                routingPreference: 'TRAFFIC_UNAWARE', computeAlternativeRoutes: false,
                languageCode: 'en-GB', units: 'METRIC',
            }, {
                headers: { 'X-Goog-Api-Key': this.config.googleMapsApiKey!,
                    'X-Goog-FieldMask': 'routes.distanceMeters,routes.legs.distanceMeters,fallbackInfo' },
                timeout: 5000, maxRedirects: 0,
            }));
        } catch {
            // Upstream errors can contain credentials and private location data.
            throw new ServiceUnavailableException('The road route could not be verified. Please try again before booking.');
        }
        if (Array.isArray(data?.routes) && data.routes.length === 0 && !data.error) {
            throw new BadRequestException('No supported driving route was found for those postcodes.');
        }
        const route = data?.routes?.[0], metres = route?.distanceMeters, legMetres = route?.legs?.[0]?.distanceMeters;
        // Real Google responses can differ by one metre between the route and its
        // single leg. Preserve the authoritative route total; reject larger drift.
        if (data?.error || data?.fallbackInfo != null || !Array.isArray(data?.routes) || data.routes.length !== 1 ||
            !Number.isSafeInteger(metres) || metres < 0 || metres > 100_000_000 ||
            !Array.isArray(route?.legs) || route.legs.length !== 1 || !Number.isSafeInteger(legMetres) || legMetres < 0 ||
            legMetres > 100_000_000 || Math.abs(legMetres - metres) > 1 || (metres === 0 && legMetres !== 0)) {
            throw new ServiceUnavailableException('The road routing service returned an unverifiable route.');
        }
        return { collectionPostcode: collection, destinationPostcode: destination,
            distanceMillimetres: metres * 1000, source: 'GOOGLE_ROUTES' as const,
            attribution: 'Google Maps', precision: addresses ? 'ADDRESS_ESTIMATE' as const : 'POSTCODE_ESTIMATE' as const };
    }

    private async route(collectionPostcode: string, destinationPostcode: string, addresses?: { collection: string; destination: string }) {
        const collection = requireUkPostcode(collectionPostcode, 'Collection postcode');
        const destination = requireUkPostcode(destinationPostcode, 'Destination postcode');
        this.enabled();
        if (this.config.routingApi === 'ROUTES') return this.currentRoute(collection, destination, addresses);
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
