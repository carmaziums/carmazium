import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { requireUkPostcode, normaliseUkPostcode } from './service-validation';
import { requireMarketplaceAddress, resolvedAddressMatchesPostcode } from './marketplace-address';

type HttpClient = { post?: (url: string, body: Record<string, unknown>, config: { headers: Record<string, string>; timeout: number; maxRedirects: number }) => Promise<{ data: any }>; get: (url: string, config: { params: Record<string, string>; timeout: number; maxRedirects: number }) => Promise<{ data: any }> };
const UNVERIFIED_ADDRESS = 'The full address could not be verified to a UK property. Check the building, street and postcode before booking.';
const MAX_REQUEST_ENDPOINTS = 16;

/** Backend request memory only. Never persist or return this provider content over HTTP. */
export type VerifiedMarketplaceEndpoint = Readonly<{
    placeId: string;
    point: Readonly<{ latitude: number; longitude: number }>;
}>;
type EndpointResolver = (address: string, postcode: string, propertyRequired: boolean) => Promise<VerifiedMarketplaceEndpoint>;
export type MarketplaceRoadRoute = {
    collectionPostcode: string; destinationPostcode: string; distanceMillimetres: number;
    source: 'GOOGLE_ROUTES' | 'GOOGLE_DISTANCE_MATRIX'; attribution: string;
    precision: 'ADDRESS_ESTIMATE' | 'POSTCODE_ESTIMATE';
};
export interface MarketplaceRoutingRequest {
    verifyProperty(postcode: string, address: string): Promise<VerifiedMarketplaceEndpoint>;
    postcodeRoute(collectionPostcode: string, destinationPostcode: string): Promise<MarketplaceRoadRoute>;
    addressRoute(collectionPostcode: string, destinationPostcode: string, collectionAddress: string, destinationAddress: string): Promise<MarketplaceRoadRoute>;
    /** Release request-local provider content; always call in the owning request's finally block. */
    dispose(): void;
}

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
    private async propertyEndpoint(address: string, postcode: string, propertyRequired: boolean): Promise<VerifiedMarketplaceEndpoint> {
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
            !point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng) || point.lat < 49 || point.lat > 61 || point.lng < -9 || point.lng > 2.5 ||
            countries.length !== 1 || countries[0].short_name !== 'GB' ||
            postcodes.length !== 1 || normaliseUkPostcode(postcodes[0].long_name) !== postcode ||
            typeof result?.place_id !== 'string' || !/^[A-Za-z0-9_-]{1,300}$/.test(result.place_id)) {
            throw new BadRequestException(UNVERIFIED_ADDRESS);
        }
        return Object.freeze({ placeId: result.place_id,
            point: Object.freeze({ latitude: point.lat, longitude: point.lng }) });
    }

    /** One explicit operation scope: property coverage checks and its road route share
     * validated endpoints, including pending lookups. No singleton or persistent cache.
     * Failed lookups also stay failed within this scope; no implicit paid retry.
     */
    createRequestContext(): MarketplaceRoutingRequest {
        const endpoints = new Map<string, Promise<VerifiedMarketplaceEndpoint>>();
        let disposed = false;
        const active = () => {
            if (disposed) throw new ServiceUnavailableException('The road routing request has ended.');
        };
        const resolve: EndpointResolver = (address, postcode, propertyRequired) => {
            active();
            const key = JSON.stringify([propertyRequired, postcode, address.toUpperCase()]);
            const existing = endpoints.get(key);
            if (existing) return existing;
            if (endpoints.size >= MAX_REQUEST_ENDPOINTS) throw new ServiceUnavailableException('Too many locations for one road routing request.');
            const pending = this.propertyEndpoint(address, postcode, propertyRequired).then(endpoint => {
                active();
                return endpoint;
            });
            endpoints.set(key, pending);
            return pending;
        };
        return Object.freeze({
            verifyProperty: async (postcode: string, address: string) => {
                active();
                const normalized = requireUkPostcode(postcode, 'Vehicle location postcode');
                const fullAddress = requireMarketplaceAddress(address, normalized, 'Vehicle location address');
                return resolve(fullAddress, normalized, true);
            },
            postcodeRoute: async (collectionPostcode: string, destinationPostcode: string) => {
                active();
                return this.route(collectionPostcode, destinationPostcode, undefined, resolve);
            },
            addressRoute: async (collectionPostcode: string, destinationPostcode: string, collectionAddress: string, destinationAddress: string) => {
                active();
                // Validate BOTH inputs before any potentially billable network request.
                const collection = requireUkPostcode(collectionPostcode, 'Collection postcode');
                const destination = requireUkPostcode(destinationPostcode, 'Destination postcode');
                return this.route(collection, destination, {
                    collection: requireMarketplaceAddress(collectionAddress, collection, 'Collection address'),
                    destination: requireMarketplaceAddress(destinationAddress, destination, 'Destination address'),
                }, resolve);
            },
            dispose: () => { disposed = true; endpoints.clear(); },
        });
    }

    /** Inspection has one property and no road leg. Do not retain geocoder content. */
    async verifyAddress(postcode: string, address: string) {
        const request = this.createRequestContext();
        try {
            await request.verifyProperty(postcode, address);
            return { attribution: 'Address verification by Google Maps' };
        } finally { request.dispose(); }
    }

    async postcodeRoute(collectionPostcode: string, destinationPostcode: string) {
        const request = this.createRequestContext();
        try { return await request.postcodeRoute(collectionPostcode, destinationPostcode); }
        finally { request.dispose(); }
    }

    async addressRoute(collectionPostcode: string, destinationPostcode: string, collectionAddress: string, destinationAddress: string) {
        const request = this.createRequestContext();
        try { return await request.addressRoute(collectionPostcode, destinationPostcode, collectionAddress, destinationAddress); }
        finally { request.dispose(); }
    }

    /** Current Routes API; never retries against the legacy API or substitutes distance.
     * Both endpoints are geocoded and checked before routing by verified place ID.
     * Traffic-unaware DRIVE and a narrow field mask avoid premium route features.
     */
    private async currentRoute(collection: string, destination: string, addresses: { collection: string; destination: string } | undefined, resolve: EndpointResolver) {
        if (!this.http.post) throw new ServiceUnavailableException('The road routing service is unavailable.');
        const fromInput = addresses?.collection ?? collection + ', UK';
        const toInput = addresses?.destination ?? destination + ', UK';
        const from = await resolve(fromInput, collection, !!addresses);
        const same = collection === destination && fromInput.toUpperCase() === toInput.toUpperCase();
        const to = same ? from : await resolve(toInput, destination, !!addresses);
        let data: any;
        await this.budget?.consume();
        try {
            ({ data } = await this.http.post('https://routes.googleapis.com/directions/v2:computeRoutes', {
                origin: { placeId: from.placeId }, destination: { placeId: to.placeId }, travelMode: 'DRIVE',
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

    private async route(collectionPostcode: string, destinationPostcode: string, addresses: { collection: string; destination: string } | undefined, resolve: EndpointResolver) {
        const collection = requireUkPostcode(collectionPostcode, 'Collection postcode');
        const destination = requireUkPostcode(destinationPostcode, 'Destination postcode');
        this.enabled();
        if (this.config.routingApi === 'ROUTES') return this.currentRoute(collection, destination, addresses, resolve);
        let origins = `${collection}, UK`, destinations = `${destination}, UK`;
        if (addresses) {
            const from = await resolve(addresses.collection, collection, true);
            const sameAddress = collection === destination && addresses.collection.toUpperCase() === addresses.destination.toUpperCase();
            const to = sameAddress ? from : await resolve(addresses.destination, destination, true);
            origins = `place_id:${from.placeId}`; destinations = `place_id:${to.placeId}`;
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