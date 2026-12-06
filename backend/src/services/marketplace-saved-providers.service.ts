import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';

export const SAVED_PROVIDER_LIMIT = 500;
export function savedProviderId(value: unknown): value is string {
    return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}
/** Personal actor bookmarks. Dealer workspace and purchase permissions are intentionally not authority here. */
@Injectable()
export class MarketplaceSavedProvidersService {
    constructor(private readonly db: PrismaService, private readonly config: ConfigService,
        private readonly catalogue: MarketplaceCatalogueService) {}
    private enabled() {
        if (this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') !== 'true')
            throw new NotFoundException('Service marketplace is not available.');
    }
    private async actor(userId: string, client: PrismaService | Prisma.TransactionClient = this.db, lock = false) {
        this.enabled();
        if (!savedProviderId(userId)) throw new BadRequestException('Invalid account.');
        const rows = await client.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM users
            WHERE id = ${userId} AND "deletedAt" IS NULL ${lock ? Prisma.sql`FOR UPDATE` : Prisma.empty}`);
        if (rows.length !== 1) throw new NotFoundException('Account not available.');
    }
    private mutation(userId: string, businessId: unknown, body: unknown) {
        this.enabled();
        if (!savedProviderId(userId) || !savedProviderId(businessId) || !body || typeof body !== 'object' ||
            Array.isArray(body) || Object.keys(body).length !== 1 || !Object.prototype.hasOwnProperty.call(body, 'expectedActorId') ||
            !savedProviderId((body as any).expectedActorId)) throw new BadRequestException('Invalid saved provider request.');
        if ((body as any).expectedActorId !== userId) throw new ConflictException('Your active account changed. Refresh saved providers.');
        return businessId;
    }
    async ids(userId: string, query: Record<string, unknown> = {}) {
        if (Object.keys(query).length) throw new BadRequestException('Invalid saved provider filters.');
        await this.actor(userId);
        const rows = await this.db.$queryRaw<{ businessId: string }[]>(Prisma.sql`SELECT "businessId"
            FROM saved_marketplace_providers WHERE "userId" = ${userId} ORDER BY "businessId" LIMIT ${SAVED_PROVIDER_LIMIT + 1}`);
        if (rows.length > SAVED_PROVIDER_LIMIT || rows.some(row => !savedProviderId(row.businessId)))
            throw new ConflictException('Saved providers could not be verified.');
        return { businessIds: rows.map(row => row.businessId) };
    }
    async save(userId: string, candidate: unknown, body: unknown) {
        const businessId = this.mutation(userId, candidate, body);
        return this.db.$transaction(async tx => {
            // Serialize this actor's count/add/remove. Target authority uses NOWAIT locks,
            // so mutual bookmarks cannot create an actor→provider wait cycle.
            await this.actor(userId, tx, true);
            const existing = await tx.$queryRaw<{ businessId: string }[]>(Prisma.sql`SELECT "businessId"
                FROM saved_marketplace_providers WHERE "userId" = ${userId} AND "businessId" = ${businessId}`);
            if (existing.length) return { businessId, saved: true };
            const [count] = await tx.$queryRaw<{ count: bigint }[]>(Prisma.sql`SELECT COUNT(*) AS count
                FROM saved_marketplace_providers WHERE "userId" = ${userId}`);
            if (!count || Number(count.count) >= SAVED_PROVIDER_LIMIT)
                throw new ConflictException('You can save up to 500 providers. Remove one before saving another.');
            await this.catalogue.lockSaveableBusiness(tx, businessId);
            await tx.$executeRaw(Prisma.sql`INSERT INTO saved_marketplace_providers ("userId", "businessId")
                VALUES (${userId}, ${businessId}) ON CONFLICT ("userId", "businessId") DO NOTHING`);
            return { businessId, saved: true };
        });
    }
    async remove(userId: string, candidate: unknown, body: unknown) {
        const businessId = this.mutation(userId, candidate, body);
        return this.db.$transaction(async tx => {
            await this.actor(userId, tx, true);
            await tx.$executeRaw(Prisma.sql`DELETE FROM saved_marketplace_providers
                WHERE "userId" = ${userId} AND "businessId" = ${businessId}`);
            return { businessId, saved: false };
        });
    }
    async list(userId: string, query: Parameters<MarketplaceCatalogueService['list']>[0]) {
        await this.actor(userId);
        return this.catalogue.list(query, userId);
    }
    async compare(userId: string, body: unknown) {
        await this.actor(userId);
        return this.catalogue.compare(body, userId);
    }
}
