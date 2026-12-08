import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { resolveDealerActor } from '../dealers/dealer-access';
import { requestedDealerWorkspace } from '../dealers/dealer-workspace-context';

type Grant = { staffId: string; canBook: boolean; canPay: boolean; revision: number; membershipUpdatedAt: Date };
type Client = Pick<Prisma.TransactionClient, 'dealerProfile' | 'dealerStaff' | '$queryRaw' | '$executeRaw'>;
export type CustomerAction = 'BOOK' | 'PAY';
export type ServiceCustomerActor = { actingUserId: string; customerId: string } & ({ isStaff: false } | { isStaff: true; staffId: string; revision: number });

/** Explicit owner grants. Runtime delegation requires its separate default-off flag. */
@Injectable()
export class ServiceCustomerPermissionsService {
    constructor(private readonly db: PrismaService, private readonly config: ConfigService) {}
    private enabled() {
        if (this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') !== 'true') throw new NotFoundException('Service customer permissions are not available.');
    }
    /** This reports delegation only; booking and checkout keep their own availability gates. */
    private delegationActive() { return this.config.get('TRADEXCHANGE_STAFF_PURCHASES_ENABLED') === 'true'; }
    private async owner(userId: string) {
        const actor = await resolveDealerActor(this.db, userId);
        if (!actor?.isOwner || actor.ownerUserId !== userId) throw new ForbiddenException('Only the business owner can manage service purchase permissions.');
        const profile = await this.db.dealerProfile.findFirst({ where: { id: actor.dealerProfileId, userId, deletedAt: null,
            user: { deletedAt: null, role: 'DEALER' } }, select: { id: true, userId: true, companyName: true } });
        if (!profile) throw new ForbiddenException('An active business owner is required.');
        return profile;
    }
    private effective(member: { id: string; updatedAt: Date }, grant?: Grant) {
        const current = !!grant && grant.membershipUpdatedAt.getTime() === member.updatedAt.getTime();
        return { staffId: member.id, canBook: current && grant!.canBook === true,
            canPay: current && grant!.canBook === true && grant!.canPay === true, revision: grant?.revision ?? 0 };
    }
    async team(userId: string) {
        this.enabled();
        const owner = await this.owner(userId);
        const members = await this.db.dealerStaff.findMany({ where: { dealerProfileId: owner.id, isActive: true, user: { deletedAt: null } },
            select: { id: true, updatedAt: true, user: { select: { firstName: true, lastName: true, email: true } } }, orderBy: { createdAt: 'asc' } });
        const grants = await this.db.$queryRaw<Grant[]>(Prisma.sql`SELECT p.* FROM service_customer_permissions p
            JOIN dealer_staff s ON s.id = p."staffId" WHERE s."dealerProfileId" = ${owner.id}`);
        return { businessId: owner.id, businessName: owner.companyName, ownerUserId: owner.userId, delegationActive: this.delegationActive(),
            members: members.map(m => ({ ...this.effective(m, grants.find(g => g.staffId === m.id)),
                name: [m.user.firstName, m.user.lastName].filter(Boolean).join(' ') || m.user.email, email: m.user.email })) };
    }
    async update(userId: string, staffId: string, body: unknown) {
        this.enabled();
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Choose valid service purchase permissions.');
        const input = body as Record<string, unknown>;
        if (Object.keys(input).some(k => !['canBook', 'canPay', 'expectedRevision'].includes(k)) ||
            typeof input.canBook !== 'boolean' || typeof input.canPay !== 'boolean' ||
            !Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 0 || (input.canPay && !input.canBook))
            throw new BadRequestException('Use true/false permissions and the current revision. Payment access requires booking access.');
        const owner = await this.owner(userId);
        return this.db.$transaction(async tx => {
            // Permission saves and membership changes serialize on the same membership row.
            await tx.$queryRaw(Prisma.sql`SELECT id FROM dealer_staff WHERE id = ${staffId} AND "dealerProfileId" = ${owner.id} FOR UPDATE`);
            const member = await tx.dealerStaff.findFirst({ where: { id: staffId, dealerProfileId: owner.id, isActive: true,
                user: { deletedAt: null }, dealerProfile: { userId, deletedAt: null, user: { role: 'DEALER', deletedAt: null } } },
                select: { id: true, userId: true, updatedAt: true } });
            if (!member || member.userId === userId) throw new NotFoundException('Active staff membership not found.');
            const [before] = await tx.$queryRaw<Grant[]>(Prisma.sql`SELECT * FROM service_customer_permissions WHERE "staffId" = ${staffId}`);
            if ((before?.revision ?? 0) !== input.expectedRevision) throw new ConflictException('Permissions changed. Refresh before saving.');
            const revision = (before?.revision ?? 0) + 1;
            await tx.$executeRaw(Prisma.sql`INSERT INTO service_customer_permissions
                ("staffId", "canBook", "canPay", revision, "membershipUpdatedAt", "grantedById")
                VALUES (${staffId}, ${input.canBook}, ${input.canPay}, ${revision}, ${member.updatedAt}, ${userId})
                ON CONFLICT ("staffId") DO UPDATE SET "canBook" = EXCLUDED."canBook", "canPay" = EXCLUDED."canPay",
                revision = EXCLUDED.revision, "membershipUpdatedAt" = EXCLUDED."membershipUpdatedAt",
                "grantedById" = EXCLUDED."grantedById", "updatedAt" = CURRENT_TIMESTAMP`);
            await tx.$executeRaw(Prisma.sql`INSERT INTO service_customer_permission_events
                (id, "staffId", "businessOwnerUserId", "actorUserId", "canBook", "canPay", revision, "membershipUpdatedAt")
                VALUES (${randomUUID()}, ${staffId}, ${owner.userId}, ${userId}, ${input.canBook}, ${input.canPay}, ${revision}, ${member.updatedAt})`);
            return { businessId: owner.id, staffId, canBook: input.canBook, canPay: input.canPay, revision, delegationActive: this.delegationActive() };
        });
    }
    /** Runtime scope: explicit workspace only; never infer an employer from a role.
     * Pass the existing transaction before taking capability/job locks.
     * Membership/grant updates serialize against this membership row lock. */
    async runtime(userId: string, action: CustomerAction, tx?: Prisma.TransactionClient, expectedCustomerId?: string): Promise<ServiceCustomerActor> {
        if (!['BOOK', 'PAY'].includes(action)) throw new ForbiddenException('Unknown customer permission.');
        const workspace = requestedDealerWorkspace(userId);
        if (workspace === undefined || workspace === 'personal') {
            if (expectedCustomerId && expectedCustomerId !== userId) throw new ForbiddenException('The purchasing account changed.');
            return { actingUserId: userId, customerId: userId, isStaff: false };
        }
        if (!/^dealer:[a-zA-Z0-9_-]{1,128}$/.test(workspace)) throw new ForbiddenException('Choose a valid work account.');
        const businessId = workspace.slice(7);
        if (tx) {
            await tx.$queryRaw(Prisma.sql`SELECT id FROM dealer_staff WHERE "userId" = ${userId} AND "dealerProfileId" = ${businessId} FOR UPDATE`);
            await tx.$queryRaw(Prisma.sql`SELECT d.id FROM dealer_profiles d JOIN users u ON u.id = d."userId" WHERE d.id = ${businessId} FOR SHARE OF d, u`);
            await tx.$queryRaw(Prisma.sql`SELECT id FROM users WHERE id = ${userId} FOR SHARE`);
        }
        const actor = await this.resolve(userId, action, tx ?? this.db, false);
        if (actor.isStaff && !this.delegationActive())
            throw new ForbiddenException('Staff service purchases are not active yet.');
        if (expectedCustomerId && actor.customerId !== expectedCustomerId) throw new ForbiddenException('The purchasing account changed.');
        return actor;
    }

    /** Server-authored purchase scope is retained in the existing immutable quotation.
     * Unscoped/old quotations and legacy jobs remain owner-only; never infer business
     * ownership merely because their customer's account also owns a dealership. */
    purchaseWorkspace(userId: string): string {
        const selected = requestedDealerWorkspace(userId);
        return selected?.startsWith('dealer:') ? selected : 'personal';
    }
    assertQuotation(actor: ServiceCustomerActor, quotation: { customerId: string; details: Prisma.JsonValue }) {
        if (!actor.isStaff) return;
        const workspace = this.purchaseWorkspace(actor.actingUserId);
        const details = quotation.details as Record<string, unknown> | null;
        if (!workspace.startsWith('dealer:') || quotation.customerId !== actor.customerId || details?.purchaseWorkspace !== workspace)
            throw new ForbiddenException('This purchase is not assigned to your selected business.');
    }
    jobsWhere(actor: ServiceCustomerActor): Prisma.ServiceJobWhereInput {
        return { customerId: actor.customerId, ...(actor.isStaff ? {
            marketplaceBooking: { is: { hold: { quotation: { customerId: actor.customerId,
                details: { path: ['purchaseWorkspace'], equals: this.purchaseWorkspace(actor.actingUserId) } } } } },
        } : {}) };
    }
    async job(userId: string, action: CustomerAction, jobId: string, tx?: Prisma.TransactionClient, expectedCustomerId?: string) {
        const actor = await this.runtime(userId, action, tx, expectedCustomerId);
        if (actor.isStaff) {
            const job = await (tx ?? this.db).serviceJob.findFirst({ where: { id: jobId, ...this.jobsWhere(actor) }, select: { id: true } });
            if (!job) throw new ForbiddenException('This purchase is not assigned to your selected business.');
        }
        return actor;
    }

    async audit(tx: Prisma.TransactionClient, actor: Awaited<ReturnType<ServiceCustomerPermissionsService['runtime']>>, action: string, resourceId: string) {
        if (!actor.isStaff) return;
        await tx.$executeRaw(Prisma.sql`INSERT INTO service_customer_action_events
            (id, "businessOwnerUserId", "actorUserId", "staffId", "grantRevision", action, "resourceId")
            VALUES (${randomUUID()}, ${actor.customerId}, ${actor.actingUserId}, ${actor.staffId}, ${actor.revision}, ${action}, ${resourceId})`);
    }

    /** Policy resolution for owner controls and runtime checks; mutations use runtime with their transaction. */
    async resolve(userId: string, action: CustomerAction, client: Client = this.db, requirePreview = true): Promise<ServiceCustomerActor> {
        if (requirePreview) this.enabled();
        if (!['BOOK', 'PAY'].includes(action)) throw new ForbiddenException('Unknown customer permission.');
        const workspace = requestedDealerWorkspace(userId);
        if (workspace === undefined || workspace === 'personal') return { actingUserId: userId, customerId: userId, isStaff: false };
        if (!/^dealer:[a-zA-Z0-9_-]{1,128}$/.test(workspace)) throw new ForbiddenException('Choose a valid work account.');
        const business = await client.dealerProfile.findFirst({ where: { id: workspace.slice(7), deletedAt: null,
            user: { role: 'DEALER', deletedAt: null } }, select: { id: true, userId: true } });
        if (!business) throw new ForbiddenException('This work account is no longer available.');
        if (business.userId === userId) return { actingUserId: userId, customerId: userId, isStaff: false };
        const member = await client.dealerStaff.findFirst({ where: { dealerProfileId: business.id, userId, isActive: true,
            user: { deletedAt: null } }, select: { id: true, updatedAt: true } });
        if (!member) throw new ForbiddenException('This staff membership is no longer active.');
        const [grant] = await client.$queryRaw<Grant[]>(Prisma.sql`SELECT * FROM service_customer_permissions WHERE "staffId" = ${member.id}`);
        const permission = this.effective(member, grant);
        if (!permission.canBook || (action === 'PAY' && !permission.canPay))
            throw new ForbiddenException(action === 'PAY'
                ? 'The owner has not granted payment access. Ask the business owner to enable "Manage service bookings" and "Make service payments" for your account.'
                : 'The owner has not granted booking access. Ask the business owner to enable "Manage service bookings" for your account. For your own requests, switch to Personal.');
        return { actingUserId: userId, customerId: business.userId, isStaff: true, staffId: member.id, revision: permission.revision };
    }
}
