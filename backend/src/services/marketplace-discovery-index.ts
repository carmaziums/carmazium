import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { geoBounds } from '../listings/search-geo';
import { MarketplaceDiscovery, DiscoveryQuery, operatingPostcode } from './marketplace-discovery';
import { GeoPoint } from './marketplace-coverage';

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;
const unavailable = () => new ServiceUnavailableException('Provider location index needs refreshing. Please retry; no booking or payment has been made.');

/** Derived private cache of the SAME shared profile; never a verified operating depot.
 * Only the explicit refresh job writes. Requests fail closed on stale/incomplete coverage.
 */
export async function refreshDiscoveryIndex(db: Db, discovery: MarketplaceDiscovery, afterId = '', batchSize = 100) {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error('Refresh batch must be 1–100.');
    const profiles = await db.$queryRaw<{ id: string; businessAddress: string | null }[]>(Prisma.sql`
        SELECT b.id, b."businessAddress" FROM dealer_profiles b JOIN users u ON u.id = b."userId"
        WHERE b.id > ${afterId} AND b."deletedAt" IS NULL AND u."deletedAt" IS NULL
        AND EXISTS (SELECT 1 FROM contractor_profiles p WHERE p."userId" = u.id AND p."deletedAt" IS NULL)
        ORDER BY b.id LIMIT ${batchSize}`);
    const postcodes = profiles.map(p => operatingPostcode(p.businessAddress));
    const locations = await discovery.resolvePostcodes(postcodes.filter((p): p is string => !!p && !p.startsWith('BT')));
    let written = 0;
    // Complete external work before writes. Recheck the source address atomically.
    for (const profile of profiles) {
        const postcode = operatingPostcode(profile.businessAddress);
        const location = postcode ? locations.get(postcode) : null;
        // Change detector only, not an authentication or integrity credential.
        const sourceHash = createHash('md5').update(profile.businessAddress ?? '').digest('hex');
        written += await db.$executeRaw(Prisma.sql`
            INSERT INTO marketplace_discovery_locations
                ("businessId", "sourceHash", postcode, latitude, longitude, region, county, district, country, "fetchedAt", "expiresAt")
            SELECT b.id, ${sourceHash}, ${location?.postcode ?? null}, ${location?.latitude ?? null}, ${location?.longitude ?? null},
                ${location?.region ?? null}, ${location?.county ?? null}, ${location?.district ?? null}, ${location?.country ?? null},
                CURRENT_TIMESTAMP, CURRENT_TIMESTAMP + ${location ? 900 : 120} * INTERVAL '1 second'
            FROM dealer_profiles b JOIN users u ON u.id = b."userId"
            WHERE b.id = ${profile.id} AND md5(COALESCE(b."businessAddress", '')) = ${sourceHash}
                AND b."deletedAt" IS NULL AND u."deletedAt" IS NULL
            ON CONFLICT ("businessId") DO UPDATE SET "sourceHash" = EXCLUDED."sourceHash", postcode = EXCLUDED.postcode,
                latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, region = EXCLUDED.region,
                county = EXCLUDED.county, district = EXCLUDED.district, country = EXCLUDED.country,
                "fetchedAt" = EXCLUDED."fetchedAt", "expiresAt" = EXCLUDED."expiresAt"`);
    }
    return { scanned: profiles.length, written, nextCursor: profiles.length === batchSize ? profiles.at(-1)!.id : null };
}

export function discoveryDistanceSql(centre: GeoPoint): Prisma.Sql {
    // Same 3958.8-mile sphere as retail haversineMiles. Clamp floating-point noise.
    const a = Prisma.sql`LEAST(1.0, GREATEST(0.0,
        power(sin(radians(g.latitude - ${centre.latitude}::double precision) / 2), 2)
        + cos(radians(${centre.latitude}::double precision)) * cos(radians(g.latitude))
        * power(sin(radians(g.longitude - ${centre.longitude}::double precision) / 2), 2)))`;
    return Prisma.sql`(3958.8 * 2 * atan2(sqrt(${a}), sqrt(1 - ${a})))`;
}

/** Indexable conservative retail bounds, followed by exact distance BEFORE LIMIT. */
export function discoveryLocationPredicate(search: ReturnType<MarketplaceDiscovery['parse']>, centre: GeoPoint | null): Prisma.Sql {
    const conditions = [Prisma.sql`g.latitude IS NOT NULL`];
    if (search.region) conditions.push(Prisma.sql`lower(g.region) = lower(${search.region})`);
    if (search.county) conditions.push(Prisma.sql`(lower(g.county) = lower(${search.county}) OR lower(g.district) = lower(${search.county}))`);
    if (search.radius !== null) {
        if (!centre) throw new BadRequestException('A search centre is required.');
        const bounds = geoBounds(centre.latitude, centre.longitude, search.radius);
        const lon = bounds.longitudeConstraint;
        // Validated GB origins/radii cannot cross the date line.
        if (!lon || 'OR' in lon) throw new BadRequestException('Unsupported search bounds.');
        conditions.push(Prisma.sql`g.latitude BETWEEN ${bounds.latitude.gte} AND ${bounds.latitude.lte}
            AND g.longitude BETWEEN ${lon.longitude.gte} AND ${lon.longitude.lte}`);
        conditions.push(Prisma.sql`${discoveryDistanceSql(centre)} <= ${search.radius}`);
    }
    return Prisma.join(conditions, ' AND ');
}

export async function indexedDiscoveryRows<T>(db: Db, discovery: MarketplaceDiscovery, query: DiscoveryQuery,
    selection: Prisma.Sql, from: Prisma.Sql, where: Prisma.Sql): Promise<T[]> {
    const search = discovery.parse(query);
    const centre = search.postcode ? (await discovery.resolvePostcodes([search.postcode])).get(search.postcode) ?? null : search.point;
    if (search.postcode && !centre) throw new BadRequestException('The search postcode could not be located. Check it and try again.');
    const fresh = Prisma.sql`g."businessId" IS NOT NULL AND g."sourceHash" = md5(COALESCE(b."businessAddress", ''))
        AND g."fetchedAt" <= CURRENT_TIMESTAMP(3) AND g."expiresAt" > CURRENT_TIMESTAMP(3)`;
    try {
        // One statement/snapshot prevents edits between readiness and matching.
        // A fresh negative record means known unavailable, not stale.
        const [result] = await db.$queryRaw<{ ready: boolean; rows: T[] }[]>(Prisma.sql`
            SELECT NOT EXISTS (
                SELECT 1 ${from} LEFT JOIN marketplace_discovery_locations g ON g."businessId" = b.id
                WHERE ${where} AND NOT (${fresh})
            ) AS ready, COALESCE((
                SELECT jsonb_agg(found) FROM (
                    ${selection}, ${centre ? discoveryDistanceSql(centre) : Prisma.sql`NULL::double precision`} AS "discoveryDistanceMiles",
                    g.region AS "discoveryRegion", g.county AS "discoveryCounty", g.district AS "discoveryDistrict"
                    ${from} JOIN marketplace_discovery_locations g ON g."businessId" = b.id
                    WHERE ${where} AND ${fresh} AND ${discoveryLocationPredicate(search, centre)}
                    ORDER BY b."companyName", u.id, r.category LIMIT 501
                ) found
            ), '[]'::jsonb) AS rows`);
        if (!result?.ready) throw unavailable();
        return result.rows;
    } catch { throw unavailable(); }
}
