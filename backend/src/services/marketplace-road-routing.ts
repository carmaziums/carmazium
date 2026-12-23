import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { requireUkPostcode, normaliseUkPostcode } from './service-validation';
import { requireMarketplaceAddress, resolvedAddressMatchesPostcode } from './marketplace-address';
import type { ApprovedOperatingBase } from './business-operating-base.service';

type HttpClient = { post?: (url: string, body: Record<string, unknown>, config: { headers: Record<string, string>; timeout: number; maxRedirects: number; signal?: AbortSignal }) => Promise<{ data: any }>; get: (url: string, config: { params: Record<string, string>; timeout: number; maxRedirects: number; signal?: AbortSignal }) => Promise<{ data: any }> };
const UNVERIFIED_ADDRESS = 'The full address could not be verified to a UK property. Check the building, street and postcode before booking.';
const MAX_REQUEST_ENDPOINTS = 16;
const MAX_REQUEST_BASE_LEGS = 32;
const MAX_REQUEST_ROUTES = 32;
const MAX_MATRIX_BASES = 500;
const REQUEST_DEADLINE_MS = 25_000;
type ActiveCheck = (() => void) & { timeoutMs?: () => number; signal?: AbortSignal };
type RoutingBudget = {
    consume(): Promise<void>;
    assertMatrixConfigured?(): void;
    reserveMatrixElements?(total: number): Promise<void>;
};
type RouteWaypoint = { placeId: string } | { location: { latLng: { latitude: number; longitude: number } } };
export type MarketplaceBaseLeg = 'BASE_TO_COLLECTION' | 'DESTINATION_TO_BASE';
/** Safe measurement only; base authority and endpoint geometry remain request-private. */
export type MarketplaceBaseRoadLeg = Readonly<{
    leg: MarketplaceBaseLeg; distanceMillimetres: number;
    source: 'GOOGLE_ROUTES' | 'GOOGLE_DISTANCE_MATRIX'; attribution: string;
    precision: 'ADDRESS_ESTIMATE';
}>;

/** Backend request memory only. Never persist or return this provider content over HTTP. */
export type VerifiedMarketplaceEndpoint = Readonly<{
    placeId: string;
    point: Readonly<{ latitude: number; longitude: number }>;
}>;
export type MarketplacePostcodeBaseRoadLeg = Readonly<Omit<MarketplaceBaseRoadLeg, 'precision'> & { precision: 'POSTCODE_ESTIMATE' }>;
export type MarketplaceBasePostcodeRequest = Readonly<{ base: ApprovedOperatingBase; legs: readonly MarketplaceBaseLeg[] }>;
export type MarketplaceBasePostcodeResult = Readonly<{ index: number; legs: readonly MarketplacePostcodeBaseRoadLeg[] }>;
type BaseSnapshot = { businessId: string; submissionId: string; revision: number;
    point: { latitude: number; longitude: number; accuracyMetres: number } };
function copyApprovedBase(base: ApprovedOperatingBase): BaseSnapshot {
    const id = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 128 && value.trim() === value;
    const bounded = (value: unknown, min: number, max: number) =>
        typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
    if (!base || !id(base.businessId) || !id(base.submissionId) || !Number.isSafeInteger(base.revision) || base.revision < 1 ||
        !base.point || !bounded(base.point.latitude, 49, 61) || !bounded(base.point.longitude, -9, 2.5) ||
        !bounded(base.point.accuracyMetres, 1, 100)) {
        throw new BadRequestException('A verified current UK operating base is required for this road leg.');
    }
    return { businessId: base.businessId, submissionId: base.submissionId, revision: base.revision,
        point: { latitude: base.point.latitude, longitude: base.point.longitude, accuracyMetres: base.point.accuracyMetres } };
}
type EndpointResolver = (address: string, postcode: string, propertyRequired: boolean) => Promise<VerifiedMarketplaceEndpoint>;
export type MarketplaceRoadRoute = {
    collectionPostcode: string; destinationPostcode: string; distanceMillimetres: number;
    source: 'GOOGLE_ROUTES' | 'GOOGLE_DISTANCE_MATRIX'; attribution: string;
    precision: 'ADDRESS_ESTIMATE' | 'POSTCODE_ESTIMATE';
};
export interface MarketplaceRoutingRequest {
    verifyProperty(postcode: string, address: string): Promise<VerifiedMarketplaceEndpoint>;
    /** Internal only: caller must resolve current base authority and recheck it before committing a quote.
     * The property must have been verified by this exact context. At most 32 distinct directed legs.
     * Consumers must preflight comparison scope; never truncate or rank only the first 32 routes. */
    approvedBaseRoute(base: ApprovedOperatingBase, property: VerifiedMarketplaceEndpoint, leg: MarketplaceBaseLeg): Promise<MarketplaceBaseRoadLeg>;
    /** One complete comparison plan per context; all directed results or one failure.
     * Postcode endpoints never gain full-property authority. At most 500 inputs / 1000 elements. */
    approvedBasePostcodeRoutes(requests: readonly MarketplaceBasePostcodeRequest[], collectionPostcode: string,
        destinationPostcode: string): Promise<readonly MarketplaceBasePostcodeResult[]>;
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
    }, private readonly budget?: RoutingBudget) {}

    /** Local configuration only: never connects to Redis or dispatches Google traffic. */
    assertBaseMatrixReady(): void {
        this.enabled();
        if (this.config.routingApi !== 'ROUTES' || !this.http.post ||
            !this.budget?.reserveMatrixElements || !this.budget?.assertMatrixConfigured) {
            throw new ServiceUnavailableException('Complete provider road comparisons are not configured.');
        }
        this.budget.assertMatrixConfigured();
    }

    private enabled() {
        if (this.config.routingApi && !['DISTANCE_MATRIX', 'ROUTES'].includes(this.config.routingApi)) {
            throw new ServiceUnavailableException('The road routing service configuration is unavailable.');
        }
        if (!this.config.enabled || !this.config.googleMapsApiKey) {
            throw new ServiceUnavailableException('Automatic road quotations are not yet available. No payment has been requested.');
        }
    }

    private async request(endpoint: 'geocode' | 'distancematrix', params: Record<string, string>, assertActive: ActiveCheck = () => {}) {
        this.enabled();
        await this.budget?.consume();
        assertActive();
        let data: any;
        try {
            ({ data } = await this.http.get(`https://maps.googleapis.com/maps/api/${endpoint}/json`, {
                params: { ...params, key: this.config.googleMapsApiKey! },
                timeout: assertActive.timeoutMs?.() ?? 5000, maxRedirects: 0,
                ...(assertActive.signal ? { signal: assertActive.signal } : {}),
            }));
        } catch {
            // Axios errors contain private addresses and API keys. Never log/return them.
            throw new ServiceUnavailableException('The road route could not be verified. Please try again before booking.');
        }
        assertActive();
        return data;
    }

    /** Keep provider-derived place IDs/coordinates in request memory only.
     * A postcode/locality centroid or a partial match is not a property address.
     */
    private async propertyEndpoint(address: string, postcode: string, propertyRequired: boolean, assertActive: ActiveCheck): Promise<VerifiedMarketplaceEndpoint> {
        const data = await this.request('geocode', { address, components: 'country:GB', language: 'en', region: 'uk' }, assertActive);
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
        const properties = new Map<VerifiedMarketplaceEndpoint, string>();
        const placeEvidence = new Map<string, { postcode: string; point: VerifiedMarketplaceEndpoint['point'] }>();
        const baseLegs = new Map<string, Promise<MarketplaceBaseRoadLeg>>();
        const routes = new Map<string, Promise<MarketplaceRoadRoute>>();
        const matrixPlans = new Map<string, Promise<readonly MarketplaceBasePostcodeResult[]>>();
        const deadline = Date.now() + REQUEST_DEADLINE_MS;
        const controller = new AbortController();
        let endedError: Error | undefined;
        let rejectEnded!: (error: Error) => void;
        const ended = new Promise<never>((_, reject) => { rejectEnded = reject; });
        // Disposing an unused context must not create an unhandled rejection.
        void ended.catch(() => undefined);
        const end = (error = new ServiceUnavailableException('The road routing request has ended.')) => {
            if (endedError) return;
            endedError = error;
            clearTimeout(timer);
            controller.abort(error);
            endpoints.clear(); properties.clear(); placeEvidence.clear(); baseLegs.clear(); matrixPlans.clear(); routes.clear();
            rejectEnded(error);
        };
        const timer = setTimeout(() => end(new ServiceUnavailableException('The road routing request timed out. Please try again.')), REQUEST_DEADLINE_MS);
        timer.unref?.();
        const active: ActiveCheck = () => {
            if (!endedError && Date.now() >= deadline) end(new ServiceUnavailableException('The road routing request timed out. Please try again.'));
            if (endedError) throw endedError;
        };
        active.timeoutMs = () => { active(); return Math.max(1, Math.min(5000, deadline - Date.now())); };
        active.signal = controller.signal;
        const scoped = <T>(pending: Promise<T>): Promise<T> => Promise.race([pending, ended]);
        const resolve: EndpointResolver = (address, postcode, propertyRequired) => {
            active();
            const key = JSON.stringify([propertyRequired, postcode, address.toUpperCase()]);
            const existing = endpoints.get(key);
            if (existing) return existing;
            if (endpoints.size >= MAX_REQUEST_ENDPOINTS) throw new ServiceUnavailableException('Too many locations for one road routing request.');
            const pending = scoped(this.propertyEndpoint(address, postcode, propertyRequired, active).then(endpoint => {
                active();
                // A verified place must have consistent postcode and geometry
                // in this operation. Reject contradictory geocoder evidence before
                // requesting a road measurement; consistent aliases remain valid.
                const prior = placeEvidence.get(endpoint.placeId);
                if (prior && (prior.postcode !== postcode ||
                    prior.point.latitude !== endpoint.point.latitude ||
                    prior.point.longitude !== endpoint.point.longitude)) {
                    const error = new ServiceUnavailableException('The address verification service returned inconsistent locations. Please try again.');
                    end(error);
                    throw error;
                }
                placeEvidence.set(endpoint.placeId, { postcode, point: endpoint.point });
                if (propertyRequired) properties.set(endpoint, postcode);
                return endpoint;
            }));
            endpoints.set(key, pending);
            return pending;
        };
        // Coalesce the same directed logical journey only during this operation.
        // Preserve failures too: a lost response may have already incurred a charge.
        const resolveRoute = (collection: string, destination: string, addresses?: { collection: string; destination: string }) => {
            active();
            const key = JSON.stringify([collection, destination, addresses?.collection.toUpperCase(), addresses?.destination.toUpperCase()]);
            const existing = routes.get(key);
            if (existing) return existing;
            if (routes.size >= MAX_REQUEST_ROUTES) throw new ServiceUnavailableException('Too many road routes for one request.');
            const pending = scoped(this.route(collection, destination, addresses, resolve, active).then(result => {
                active();
                return Object.freeze(result);
            }));
            routes.set(key, pending);
            return pending;
        };
        return Object.freeze({
            verifyProperty: async (postcode: string, address: string) => {
                active();
                const normalized = requireUkPostcode(postcode, 'Vehicle location postcode');
                const fullAddress = requireMarketplaceAddress(address, normalized, 'Vehicle location address');
                return resolve(fullAddress, normalized, true);
            },
            approvedBaseRoute: async (base: ApprovedOperatingBase, property: VerifiedMarketplaceEndpoint, leg: MarketplaceBaseLeg) => {
                active();
                const postcode = properties.get(property);
                if (!postcode) throw new BadRequestException('The property must be verified in this road routing request.');
                if (!['BASE_TO_COLLECTION', 'DESTINATION_TO_BASE'].includes(leg)) {
                    throw new BadRequestException('A supported operating-base route direction is required.');
                }
                // Snapshot before yielding; caller remains responsible for current authority.
                const snapshot = copyApprovedBase(base);
                const point = { latitude: snapshot.point.latitude, longitude: snapshot.point.longitude };
                const key = JSON.stringify([snapshot.businessId, snapshot.submissionId, snapshot.revision,
                    point.latitude, point.longitude, snapshot.point.accuracyMetres, property.placeId, postcode, property.point.latitude, property.point.longitude, leg]);
                const existing = baseLegs.get(key);
                if (existing) return existing;
                if (baseLegs.size >= MAX_REQUEST_BASE_LEGS) {
                    throw new ServiceUnavailableException('Too many operating-base road legs for one request. Refine the provider search before comparing prices.');
                }
                const pending = scoped(this.baseRoute(point, property, postcode, leg, active).then(result => {
                    active();
                    return Object.freeze({ ...result, leg, precision: 'ADDRESS_ESTIMATE' as const });
                }));
                baseLegs.set(key, pending);
                return pending;
            },
            approvedBasePostcodeRoutes: async (requests: readonly MarketplaceBasePostcodeRequest[], collectionPostcode: string, destinationPostcode: string) => {
                active();
                this.assertBaseMatrixReady();
                const collection = requireUkPostcode(collectionPostcode, 'Collection postcode');
                const destination = requireUkPostcode(destinationPostcode, 'Destination postcode');
                if (!Array.isArray(requests) || requests.length > MAX_MATRIX_BASES) {
                    throw new BadRequestException('Compare at most 500 approved operating bases in one request.');
                }
                // Copy and validate the complete plan before geocoding, quota reservation or traffic.
                const plan = requests.map(request => {
                    if (!request || !Array.isArray(request.legs) || !request.legs.length || request.legs.length > 2 ||
                        new Set(request.legs).size !== request.legs.length ||
                        request.legs.some(leg => !['BASE_TO_COLLECTION', 'DESTINATION_TO_BASE'].includes(leg))) {
                        throw new BadRequestException('Explicit supported operating-base directions are required.');
                    }
                    return { base: copyApprovedBase(request.base), legs: [...request.legs] as MarketplaceBaseLeg[] };
                });
                if (!plan.length) return Object.freeze([]);
                const key = JSON.stringify([collection, destination, plan]);
                const existing = matrixPlans.get(key);
                if (existing) return existing;
                if (matrixPlans.size) throw new BadRequestException('Use one complete provider comparison plan per routing request.');
                const pending = scoped(this.basePostcodeMatrix(plan, collection, destination, resolve, active))
                    .catch(error => { end(error); throw error; });
                matrixPlans.set(key, pending);
                return pending;
            },
            postcodeRoute: async (collectionPostcode: string, destinationPostcode: string) => {
                active();
                return resolveRoute(requireUkPostcode(collectionPostcode, 'Collection postcode'),
                    requireUkPostcode(destinationPostcode, 'Destination postcode'));
            },
            addressRoute: async (collectionPostcode: string, destinationPostcode: string, collectionAddress: string, destinationAddress: string) => {
                active();
                // Validate BOTH inputs before any potentially billable network request.
                const collection = requireUkPostcode(collectionPostcode, 'Collection postcode');
                const destination = requireUkPostcode(destinationPostcode, 'Destination postcode');
                return resolveRoute(collection, destination, {
                    collection: requireMarketplaceAddress(collectionAddress, collection, 'Collection address'),
                    destination: requireMarketplaceAddress(destinationAddress, destination, 'Destination address'),
                });
            },
            dispose: () => end(),
        });
    }


    /** Request only N bases x one collection and one destination x M bases.
     * No quadratic cross-product, partial result or candidate truncation. */
    private async basePostcodeMatrix(plan: { base: BaseSnapshot; legs: MarketplaceBaseLeg[] }[],
        collection: string, destination: string, resolve: EndpointResolver, active: ActiveCheck): Promise<readonly MarketplaceBasePostcodeResult[]> {
        const directions = ['BASE_TO_COLLECTION', 'DESTINATION_TO_BASE'] as const;
        const points = directions.map(leg => {
            const unique = new Map<string, { latitude: number; longitude: number }>();
            for (const item of plan) if (item.legs.includes(leg)) {
                const point = { latitude: item.base.point.latitude, longitude: item.base.point.longitude };
                unique.set(JSON.stringify(point), point);
            }
            return [...unique.values()];
        });
        const [from, to] = await Promise.all([
            points[0].length ? resolve(collection + ', UK', collection, false) : Promise.resolve(null),
            points[1].length ? resolve(destination + ', UK', destination, false) : Promise.resolve(null),
        ]);
        active();
        const total = points[0].length + points[1].length;
        // Reserve the complete element count once before BOTH matrices. No per-HTTP
        // increment, retry, refund or fallback can undercount uncertain attempts.
        await this.budget!.reserveMatrixElements!(total);
        active();
        const measured = await Promise.all(points.map((group, index) => group.length
            ? this.matrixDirection(group, (index === 0 ? from : to)!, directions[index], active)
            : Promise.resolve([] as number[])));
        active();
        const distances = points.map((group, index) => new Map(group.map((point, i) => [JSON.stringify(point), measured[index][i]])));
        return Object.freeze(plan.map((item, index) => Object.freeze({
            index, legs: Object.freeze(item.legs.map(leg => {
                const direction = leg === 'BASE_TO_COLLECTION' ? 0 : 1;
                const key = JSON.stringify({ latitude: item.base.point.latitude, longitude: item.base.point.longitude });
                return Object.freeze({ leg, distanceMillimetres: distances[direction].get(key)!,
                    source: 'GOOGLE_ROUTES' as const, attribution: 'Google Maps', precision: 'POSTCODE_ESTIMATE' as const });
            })),
        })));
    }

    private async matrixDirection(points: { latitude: number; longitude: number }[], postcode: VerifiedMarketplaceEndpoint,
        leg: MarketplaceBaseLeg, active: ActiveCheck): Promise<number[]> {
        active();
        const baseWaypoints = points.map(point => ({ waypoint: { location: { latLng: point } } }));
        const customer = [{ waypoint: { placeId: postcode.placeId } }];
        const outbound = leg === 'BASE_TO_COLLECTION';
        let data: any;
        try {
            ({ data } = await this.http.post!('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
                origins: outbound ? baseWaypoints : customer, destinations: outbound ? customer : baseWaypoints,
                travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE', languageCode: 'en-GB', units: 'METRIC',
            }, { headers: { 'X-Goog-Api-Key': this.config.googleMapsApiKey!,
                'X-Goog-FieldMask': 'originIndex,destinationIndex,status,condition,distanceMeters,fallbackInfo' },
                timeout: active.timeoutMs?.() ?? 5000, maxRedirects: 0, signal: active.signal }));
        } catch {
            throw new ServiceUnavailableException('The complete provider road comparison could not be verified. Please try again.');
        }
        active();
        const invalid = () => new ServiceUnavailableException('The road routing service returned an incomplete or unverifiable provider comparison.');
        if (!Array.isArray(data) || data.length !== points.length) throw invalid();
        const measured = new Map<number, number>();
        for (const element of data) {
            if (!element || typeof element !== 'object' || Array.isArray(element)) throw invalid();
            // Proto3 may omit default zero indices, OK status code and distance.
            // ROUTE_EXISTS is non-default and mandatory: absent routes cannot become zero prices.
            const origin = element.originIndex === undefined ? 0 : element.originIndex;
            const destination = element.destinationIndex === undefined ? 0 : element.destinationIndex;
            const metres = element.distanceMeters === undefined ? 0 : element.distanceMeters;
            const status = element.status === undefined ? {} : element.status;
            if (!status || typeof status !== 'object' || Array.isArray(status) ||
                (status.code !== undefined && status.code !== 0) || element.condition !== 'ROUTE_EXISTS' ||
                element.fallbackInfo != null || !Number.isSafeInteger(origin) || !Number.isSafeInteger(destination) ||
                origin < 0 || destination < 0 || (outbound ? destination !== 0 || origin >= points.length : origin !== 0 || destination >= points.length) ||
                !Number.isSafeInteger(metres) || metres < 0 || metres > 100_000_000) throw invalid();
            const index = outbound ? origin : destination;
            if (measured.has(index)) throw invalid();
            measured.set(index, metres * 1000);
        }
        if (measured.size !== points.length) throw invalid();
        return points.map((_, index) => measured.get(index)!);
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
    private async currentRoute(collection: string, destination: string, addresses: { collection: string; destination: string } | undefined, resolve: EndpointResolver, assertActive: ActiveCheck) {
        if (!this.http.post) throw new ServiceUnavailableException('The road routing service is unavailable.');
        const fromInput = addresses?.collection ?? collection + ', UK';
        const toInput = addresses?.destination ?? destination + ', UK';
        const from = await resolve(fromInput, collection, !!addresses);
        const same = collection === destination && fromInput.toUpperCase() === toInput.toUpperCase();
        const to = same ? from : await resolve(toInput, destination, !!addresses);
        const result = await this.currentRouteDistance({ placeId: from.placeId }, { placeId: to.placeId }, assertActive);
        return { collectionPostcode: collection, destinationPostcode: destination, ...result,
            precision: addresses ? 'ADDRESS_ESTIMATE' as const : 'POSTCODE_ESTIMATE' as const };
    }

    private async currentRouteDistance(origin: RouteWaypoint, destination: RouteWaypoint, assertActive: ActiveCheck = () => {}) {
        this.enabled();
        if (!this.http.post) throw new ServiceUnavailableException('The road routing service is unavailable.');
        let data: any;
        await this.budget?.consume();
        assertActive();
        try {
            ({ data } = await this.http.post('https://routes.googleapis.com/directions/v2:computeRoutes', {
                origin, destination, travelMode: 'DRIVE',
                routingPreference: 'TRAFFIC_UNAWARE', computeAlternativeRoutes: false,
                languageCode: 'en-GB', units: 'METRIC',
            }, {
                headers: { 'X-Goog-Api-Key': this.config.googleMapsApiKey!,
                    'X-Goog-FieldMask': 'routes.distanceMeters,routes.legs.distanceMeters,fallbackInfo' },
                timeout: assertActive.timeoutMs?.() ?? 5000, maxRedirects: 0,
                ...(assertActive.signal ? { signal: assertActive.signal } : {}),
            }));
        } catch {
            // Upstream errors can contain credentials and private location data.
            throw new ServiceUnavailableException('The road route could not be verified. Please try again before booking.');
        }
        assertActive();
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
        return { distanceMillimetres: metres * 1000, source: 'GOOGLE_ROUTES' as const, attribution: 'Google Maps' };
    }

    /** Direct first-party coordinates are sent only to the existing route provider.
     * Google may snap them to a nearby road; this is an estimate, not an access-point guarantee.
     * No reverse geocoding, persistent cache, logging, fallback or extra route is introduced. */
    private async baseRoute(point: { latitude: number; longitude: number }, property: VerifiedMarketplaceEndpoint,
        postcode: string, leg: MarketplaceBaseLeg, assertActive: ActiveCheck) {
        this.enabled();
        const outbound = leg === 'BASE_TO_COLLECTION';
        if (this.config.routingApi === 'ROUTES') {
            const base = { location: { latLng: point } }, customer = { placeId: property.placeId };
            return this.currentRouteDistance(outbound ? base : customer, outbound ? customer : base, assertActive);
        }
        const coordinate = point.latitude + ',' + point.longitude, customer = 'place_id:' + property.placeId;
        const data = await this.request('distancematrix', {
            origins: outbound ? coordinate : customer, destinations: outbound ? customer : coordinate,
            mode: 'driving', units: 'imperial', language: 'en', region: 'uk',
        }, assertActive);
        if (data?.status !== 'OK') throw new ServiceUnavailableException('The road routing service is unavailable.');
        const ukAddress = (value: unknown) => typeof value === 'string' && /[,\s](?:UK|United Kingdom)\s*$/i.test(value);
        if (!Array.isArray(data.origin_addresses) || data.origin_addresses.length !== 1 ||
            !Array.isArray(data.destination_addresses) || data.destination_addresses.length !== 1 ||
            !Array.isArray(data.rows) || data.rows.length !== 1 ||
            !Array.isArray(data.rows[0]?.elements) || data.rows[0].elements.length !== 1 ||
            !ukAddress(data.origin_addresses[0]) || !ukAddress(data.destination_addresses[0]) ||
            !resolvedAddressMatchesPostcode(outbound ? data.destination_addresses[0] : data.origin_addresses[0], postcode)) {
            throw new ServiceUnavailableException('The road route could not confirm the UK operating base and verified property.');
        }
        const element = data.rows[0].elements[0];
        if (element?.status !== 'OK') throw new BadRequestException('No supported driving route was found for this operating-base leg.');
        const metres = element.distance?.value;
        if (!Number.isSafeInteger(metres) || metres < 0 || metres > 100_000_000) {
            throw new ServiceUnavailableException('The road routing service returned an invalid distance.');
        }
        return { distanceMillimetres: metres * 1000, source: 'GOOGLE_DISTANCE_MATRIX' as const, attribution: 'Google Maps' };
    }

    private async route(collectionPostcode: string, destinationPostcode: string, addresses: { collection: string; destination: string } | undefined, resolve: EndpointResolver, assertActive: ActiveCheck) {
        const collection = requireUkPostcode(collectionPostcode, 'Collection postcode');
        const destination = requireUkPostcode(destinationPostcode, 'Destination postcode');
        this.enabled();
        if (this.config.routingApi === 'ROUTES') return this.currentRoute(collection, destination, addresses, resolve, assertActive);
        let origins = `${collection}, UK`, destinations = `${destination}, UK`;
        if (addresses) {
            const from = await resolve(addresses.collection, collection, true);
            const sameAddress = collection === destination && addresses.collection.toUpperCase() === addresses.destination.toUpperCase();
            const to = sameAddress ? from : await resolve(addresses.destination, destination, true);
            origins = `place_id:${from.placeId}`; destinations = `place_id:${to.placeId}`;
        }
        const data = await this.request('distancematrix', {
            origins, destinations, mode: 'driving', units: 'imperial', language: 'en', region: 'uk',
        }, assertActive);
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