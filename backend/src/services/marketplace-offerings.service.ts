import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { OFFERING_CATEGORIES, OfferingCategory, OfferingConfiguration, offeringMissingFields, parseOfferingConfiguration, parseTransportSettings, TRANSPORT_CATEGORIES } from './marketplace-offering-config';

type RevisionRow = { id: string; capabilityId: string; category: OfferingCategory; revision: number; configuration: OfferingConfiguration; createdAt: Date };

@Injectable()
export class MarketplaceOfferingsService {
    constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) { }

    private enabled() {
        if (this.config.get<string>('TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED') !== 'true') {
            throw new NotFoundException('Service configuration is not available.');
        }
    }

    private response(row: RevisionRow) {
        return { ...row, status: 'DRAFT' as const, published: false as const,
            missingFields: offeringMissingFields(row.category, row.configuration) };
    }

    async listMine(userId: string) {
        this.enabled();
        const rows = await this.prisma.$queryRaw<RevisionRow[]>(Prisma.sql`
            SELECT DISTINCT ON (r."capabilityId", r.category)
                r.id, r."capabilityId", r.category, r.revision, r.configuration, r."createdAt"
            FROM service_offering_revisions r
            JOIN contractor_capabilities c ON c.id = r."capabilityId"
            JOIN contractor_profiles p ON p.id = c."contractorId"
            JOIN users u ON u.id = p."userId"
            JOIN dealer_profiles b ON b."userId" = u.id
            WHERE p."userId" = ${userId} AND p."deletedAt" IS NULL
                AND u."deletedAt" IS NULL AND b."deletedAt" IS NULL
            ORDER BY r."capabilityId", r.category, r.revision DESC
        `);
        return rows.map(row => this.response(row));
    }

    async save(userId: string, capabilityId: string, category: OfferingCategory, body: unknown) {
        this.enabled();
        if (!OFFERING_CATEGORIES.includes(category)) throw new BadRequestException('Unsupported service category.');
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some(k => !['expectedRevision', 'configuration'].includes(k))) {
            throw new BadRequestException('Only expectedRevision and configuration may be submitted.');
        }
        const input = body as { expectedRevision: number; configuration: unknown };
        if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 || input.expectedRevision >= 2_147_483_647) {
            throw new BadRequestException('Expected revision must be a non-negative integer.');
        }
        const configuration = parseOfferingConfiguration(category, input.configuration);
        const serviceType = category === 'inspection' ? 'INSPECTION' : 'DELIVERY';
        return this.prisma.$transaction(async tx => {
            // Serialize saves even when no draft exists yet. Ownership is checked in
            // the same locking query; staff and outsiders cannot inherit owner rights.
            const owned = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
                SELECT c.id FROM contractor_capabilities c
                JOIN contractor_profiles p ON p.id = c."contractorId"
                JOIN users u ON u.id = p."userId"
                JOIN dealer_profiles b ON b."userId" = u.id
                WHERE c.id = ${capabilityId} AND c."serviceType"::text = ${serviceType}
                    AND p."userId" = ${userId} AND p."deletedAt" IS NULL
                    AND u."deletedAt" IS NULL AND b."deletedAt" IS NULL
                FOR UPDATE OF c FOR SHARE OF p, u, b
            `);
            if (!owned.length) throw new NotFoundException('Service capability not found.');
            if (category !== 'inspection') {
                const shared = await tx.$queryRaw<{ grouped: boolean }[]>(Prisma.sql`
                    SELECT (configuration ? 'transportSettings') AS grouped FROM service_offering_revisions
                    WHERE "capabilityId" = ${capabilityId} AND category = 'delivery' ORDER BY revision DESC LIMIT 1
                `);
                if (shared[0]?.grouped) throw new ConflictException('Save shared transportation settings to preserve service overrides.');
                if (configuration.transportSettings) throw new BadRequestException('Use the shared transportation settings endpoint.');
            }
            const latest = await tx.$queryRaw<{ revision: number }[]>(Prisma.sql`
                SELECT revision FROM service_offering_revisions
                WHERE "capabilityId" = ${capabilityId} AND category = ${category}
                ORDER BY revision DESC LIMIT 1
            `);
            if ((latest[0]?.revision ?? 0) !== input.expectedRevision) {
                throw new ConflictException('These settings changed. Reload them before saving again.');
            }
            const revision = input.expectedRevision + 1;
            const priceVersion = `${capabilityId}:${category}:${revision}`;
            if (configuration.pricing) configuration.pricing.version = priceVersion;
            configuration.inspectionPackages.forEach(pkg => { pkg.pricing.version = `${priceVersion}:${pkg.id}`; });
            const rows = await tx.$queryRaw<RevisionRow[]>(Prisma.sql`
                INSERT INTO service_offering_revisions
                    (id, "capabilityId", category, revision, configuration, "createdById", "createdAt")
                VALUES (${randomUUID()}, ${capabilityId}, ${category}, ${revision},
                    ${JSON.stringify(configuration)}::jsonb, ${userId}, CURRENT_TIMESTAMP)
                RETURNING id, "capabilityId", category, revision, configuration, "createdAt"
            `);
            return this.response(rows[0]);
        }, { timeout: 10_000 });
    }
    async saveTransport(userId: string, capabilityId: string, body: unknown) {
        this.enabled();
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['expectedRevisions', 'settings'].includes(k))) throw new BadRequestException('Invalid transportation settings request.');
        const input = body as { expectedRevisions: Record<string, number>; settings: unknown };
        if (!input.expectedRevisions || Object.keys(input.expectedRevisions).length !== 3 || TRANSPORT_CATEGORIES.some(c => !Number.isSafeInteger(input.expectedRevisions[c]) || input.expectedRevisions[c] < 0 || input.expectedRevisions[c] >= 2147483647)) throw new BadRequestException('Provide the current revision for each transport service.');
        if (Buffer.byteLength(JSON.stringify(input.settings) || '', 'utf8') > 65536) throw new BadRequestException('Transport settings exceed 64 KiB.');
        const settings = parseTransportSettings(input.settings);
        return this.prisma.$transaction(async tx => {
            const owned = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
                SELECT c.id FROM contractor_capabilities c
                JOIN contractor_profiles p ON p.id = c."contractorId"
                JOIN users u ON u.id = p."userId"
                JOIN dealer_profiles b ON b."userId" = u.id
                WHERE c.id = ${capabilityId} AND c."serviceType"::text = 'DELIVERY'
                    AND p."userId" = ${userId} AND p."deletedAt" IS NULL
                    AND u."deletedAt" IS NULL AND b."deletedAt" IS NULL
                FOR UPDATE OF c FOR SHARE OF p, u, b
            `);
            if (!owned.length) throw new NotFoundException('Service capability not found.');
            const latest = await tx.$queryRaw<{ category: string; revision: number; configuration: OfferingConfiguration }[]>(Prisma.sql`
                SELECT DISTINCT ON (category) category, revision, configuration FROM service_offering_revisions
                WHERE "capabilityId" = ${capabilityId} ORDER BY category, revision DESC
            `);
            for (const category of TRANSPORT_CATEGORIES) {
                if ((latest.find(r => r.category === category)?.revision ?? 0) !== input.expectedRevisions[category]) throw new ConflictException('Transport settings changed. Reload all services before saving again.');
            }
            const saved: ReturnType<MarketplaceOfferingsService['response']>[] = [];
            for (const category of TRANSPORT_CATEGORIES) {
                const revision = input.expectedRevisions[category] + 1;
                const configuration = parseOfferingConfiguration(category, {
                    ...settings.defaults, ...settings.overrides[category],
                    title: latest.find(r => r.category === category)?.configuration.title || `Vehicle ${category}`,
                    ...(category === 'delivery' ? { transportSettings: settings } : {}),
                });
                if (configuration.pricing) configuration.pricing.version = `${capabilityId}:${category}:${revision}`;
                const rows = await tx.$queryRaw<RevisionRow[]>(Prisma.sql`
                    INSERT INTO service_offering_revisions (id, "capabilityId", category, revision, configuration, "createdById", "createdAt")
                    VALUES (${randomUUID()}, ${capabilityId}, ${category}, ${revision}, ${JSON.stringify(configuration)}::jsonb, ${userId}, CURRENT_TIMESTAMP)
                    RETURNING id, "capabilityId", category, revision, configuration, "createdAt"
                `);
                saved.push(this.response(rows[0]));
            }
            return saved;
        }, { timeout: 10000 });
    }

}
