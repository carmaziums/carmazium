import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import { providerDiscoveryMiles, GeoPoint } from './marketplace-coverage';
import { normaliseUkPostcode } from './service-validation';

export const DISCOVERY_KEYS = ['nearPostcode', 'latitude', 'longitude', 'radiusMiles', 'region', 'county', 'sort'] as const;
export type DiscoveryQuery = Partial<Record<typeof DISCOVERY_KEYS[number], string>>;
export const DISCOVERY_ATTRIBUTION = "Postcodes.io. Contains Ordnance Survey data © Crown copyright and database right 2025. Contains Royal Mail data © Royal Mail copyright and database right 2025. Contains National Statistics data © Crown copyright and database right 2025. Contains NRS data © Crown copyright and database right 2025.";
export type PostcodeLocation = GeoPoint & { postcode: string; region: string | null; county: string | null; district: string | null; country: string };
type Http = Pick<typeof axios, 'post'>;
type Search = { postcode: string | null; point: GeoPoint | null; radius: number | null; region: string | null; county: string | null; nearest: boolean; active: boolean };
const countries = ['England', 'Scotland', 'Wales'];
const number = (value: string | undefined) => value !== undefined && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
const validPoint = (p: GeoPoint) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && p.latitude >= 49 && p.latitude <= 61 && p.longitude >= -9 && p.longitude <= 2.5;
const label = (value: unknown): string | null => typeof value === 'string' && value.trim() && value.length <= 120 ? value.trim() : null;
const unavailable = () => new ServiceUnavailableException('Provider locations could not be checked. Please retry; no booking or payment has been made.');

/** Uses the same Postcodes.io data source as retail LocationContext.
 * Only postcode-centre discovery, never road mileage, KYC or booking authority.
 * Memory-only bounded cache; no new identity/profile/location database.
 */
export class MarketplaceDiscovery {
    private readonly cache = new Map<string, { value: PostcodeLocation | null; expires: number }>();
    constructor(private readonly enabled: boolean, private readonly http: Http = axios) {}
    parse(query: DiscoveryQuery): Search {
        const active = DISCOVERY_KEYS.some(k => query[k] !== undefined && query[k] !== '' && !(k === 'sort' && query[k] === 'name') && !(k === 'radiusMiles' && query[k] === 'unlimited'));
        if (active && !this.enabled) throw new ServiceUnavailableException('Provider location filters are not yet available.');
        const postcode = query.nearPostcode ? normaliseUkPostcode(query.nearPostcode) : null;
        if (query.nearPostcode && !postcode) throw new BadRequestException('Enter a valid search postcode.');
        // NI commercial-data licensing remains separate; do not silently use unapproved data.
        if (postcode?.startsWith('BT')) throw new BadRequestException('Northern Ireland postcode-distance search is not yet available. Use the existing service postcode filters.');
        const hasCoordinates = query.latitude !== undefined || query.longitude !== undefined;
        const point = hasCoordinates ? { latitude: number(query.latitude), longitude: number(query.longitude) } : null;
        if (point && (!validPoint(point) || postcode)) throw new BadRequestException('Choose either a postcode or a valid current location.');
        const radius = query.radiusMiles && query.radiusMiles !== 'unlimited' ? number(query.radiusMiles) : null;
        if (radius !== null && ![5, 10, 25, 50, 100].includes(radius)) throw new BadRequestException('Choose a supported search radius.');
        if (query.sort && !['name', 'nearest'].includes(query.sort)) throw new BadRequestException('Choose a supported provider order.');
        const nearest = query.sort === 'nearest';
        if ((radius !== null || nearest) && !postcode && !point) throw new BadRequestException('Enter a postcode or use your current location for distance search.');
        const region = query.region ? label(query.region) : null, county = query.county ? label(query.county) : null;
        if (query.region && !region || query.county && !county) throw new BadRequestException('Enter a valid provider region or county/council area.');
        return { postcode, point, radius, region, county, nearest, active };
    }
    async resolvePostcodes(postcodes: string[]): Promise<Map<string, PostcodeLocation | null>> {
        const unique = [...new Set(postcodes)];
        if (unique.some(p => normaliseUkPostcode(p) !== p || p.startsWith('BT'))) throw unavailable();
        if (unique.length > 501) throw unavailable();
        const now = Date.now();
        // A later batch or concurrent search can evict a hit before this request
        // finishes. Keep this lookup independent of the bounded shared cache.
        const resolved = new Map<string, PostcodeLocation | null>();
        const missing: string[] = [];
        for (const postcode of unique) {
            const cached = this.cache.get(postcode);
            if (cached && cached.expires > now) resolved.set(postcode, cached.value);
            else missing.push(postcode);
        }
        // Retail's postcode lookup provider supports at most 100 postcodes per bulk request.
        // Requests are sequential and bounded by the existing 500-provider candidate guard.
        for (let start = 0; start < missing.length; start += 100) {
            const batch = missing.slice(start, start + 100);
            let data: any;
            try {
                ({ data } = await this.http.post('https://api.postcodes.io/postcodes', { postcodes: batch }, {
                    timeout: 5000, maxRedirects: 0,
                    params: { filter: 'postcode,latitude,longitude,region,admin_county,admin_district,country,date_of_termination' },
                }));
            } catch { throw unavailable(); }
            if (data?.status !== 200 || !Array.isArray(data.result) || data.result.length !== batch.length) throw unavailable();
            const received = new Map<string, PostcodeLocation | null>();
            for (const item of data.result) {
                const requested = normaliseUkPostcode(item?.query);
                if (!requested || !batch.includes(requested) || received.has(requested)) throw unavailable();
                if (item.result === null) { received.set(requested, null); continue; }
                const r = item.result, point = { latitude: r?.latitude, longitude: r?.longitude };
                if (normaliseUkPostcode(r?.postcode) !== requested || !validPoint(point) ||
                    !countries.includes(r?.country) || r.date_of_termination) throw unavailable();
                const region = label(r.region) || (r.country === 'England' ? null : r.country);
                received.set(requested, { ...point, postcode: requested, region,
                    county: typeof r.admin_county === 'string' && r.admin_county.startsWith('(pseudo)') ? null : label(r.admin_county), district: label(r.admin_district), country: r.country });
            }
            for (const [p, value] of received) {
                resolved.set(p, value);
                this.cache.delete(p);
                if (this.cache.size >= 2000) this.cache.delete(this.cache.keys().next().value!);
                this.cache.set(p, { value, expires: Date.now() + (value ? 15 : 2) * 60_000 });
            }
        }
        if (resolved.size !== unique.length) throw unavailable();
        return new Map(unique.map(p => [p, resolved.get(p)!]));
    }
    async filter<T extends { id: string; businessAddress: string | null; companyName: string; businessUserId: string; category: string }>(rows: T[], query: DiscoveryQuery) {
        const search = this.parse(query);
        if (!search.active) return rows;
        const bases = new Map(rows.map(row => [row.id, operatingPostcode(row.businessAddress)]));
        const postcodes = [...bases.values()].filter((p): p is string => !!p && !p.startsWith('BT'));
        if (search.postcode) postcodes.push(search.postcode);
        const locations = await this.resolvePostcodes(postcodes);
        const centre = search.postcode ? locations.get(search.postcode) : search.point;
        if (search.postcode && !centre) throw new BadRequestException('The search postcode could not be located. Check it and try again.');
        const result = rows.flatMap(row => {
            const postcode = bases.get(row.id), base = postcode ? locations.get(postcode) : null;
            if (!base) return [];
            if (search.region && base.region?.toLowerCase() !== search.region.toLowerCase()) return [];
            if (search.county && ![base.county, base.district].some(v => v?.toLowerCase() === search.county!.toLowerCase())) return [];
            const distance = centre ? providerDiscoveryMiles(base, centre) : null;
            if (search.radius !== null && (distance === null || distance > search.radius)) return [];
            return [{ ...row, discoveryDistanceMiles: distance, discoveryRegion: base.region,
                discoveryCounty: base.county, discoveryDistrict: base.district }];
        });
        if (search.nearest) result.sort((a, b) => a.discoveryDistanceMiles! - b.discoveryDistanceMiles! ||
            a.companyName.localeCompare(b.companyName) || a.businessUserId.localeCompare(b.businessUserId) || a.category.localeCompare(b.category));
        return result;
    }
}
/** Only the existing shared business address supplies the base. Ambiguity fails closed.
 * Street addresses and coordinates never leave the server in provider results.
 */
export function operatingPostcode(address: string | null): string | null {
    const matches = address?.match(/\b(?:GIR\s*0AA|[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/gi) ?? [];
    const values = [...new Set(matches.map(normaliseUkPostcode).filter((p): p is string => !!p))];
    return values.length === 1 ? values[0] : null;
}
