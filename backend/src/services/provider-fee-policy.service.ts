import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CUSTOMER_CHARGE_PREVIEW } from './marketplace-customer-charge';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { assertSandboxDatabase, providerFeeSandbox } from './marketplace-fee-policy-snapshot';
import { customerChargeTerms, providerFeePolicyDocument } from './provider-fee-policy.document';

type Receipt = { id: string; contractorId: string; actorUserId: string; policyVersion: string; documentSha256: string; documentText: string; channel: string; acceptedAt: Date };
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

/** Actor-only consent, once per existing business/provider. No staff inheritance or financial mutation. */
@Injectable()
export class ProviderFeePolicyService {
    constructor(private readonly db: PrismaService, private readonly config: ConfigService) {}
    private document() {
        const preview = this.config.get(CUSTOMER_CHARGE_PREVIEW) === 'true';
        if ((preview && !providerFeeSandbox(this.config)) || this.config.get('TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED') !== 'true')
            throw new NotFoundException('Provider fee acceptance is not available.');
        return preview ? customerChargeTerms() : providerFeePolicyDocument();
    }
    private async owner(tx: Prisma.TransactionClient, userId: string, lock: boolean) {
        if (!uuid(userId)) throw new BadRequestException('Invalid account.');
        const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT p.id FROM contractor_profiles p
            JOIN users u ON u.id = p."userId"
            JOIN dealer_profiles b ON b."userId" = u.id
            WHERE p."userId" = ${userId} AND p."deletedAt" IS NULL
                AND u."deletedAt" IS NULL AND b."deletedAt" IS NULL AND u."isEmailVerified" = true
            ${lock ? Prisma.sql`FOR UPDATE OF p FOR SHARE OF u, b` : Prisma.sql`FOR SHARE OF p, u, b`}
        `);
        if (rows.length !== 1) throw new NotFoundException('The active account must own an existing service business.');
        return rows[0].id;
    }
    private async receipt(tx: Prisma.TransactionClient, contractorId: string, userId: string, policy: ReturnType<typeof providerFeePolicyDocument | typeof customerChargeTerms>) {
        const rows = await tx.$queryRaw<Receipt[]>(Prisma.sql`SELECT id, "contractorId", "actorUserId",
            "policyVersion", "documentSha256", "documentText", channel, "acceptedAt"
            FROM provider_fee_acceptances WHERE "contractorId" = ${contractorId}
                AND "policyVersion" = ${policy.version}`);
        if (rows.length > 1) throw new ConflictException('Provider fee acceptance requires review.');
        const row = rows[0];
        if (!row) return null;
        if (row.contractorId !== contractorId || row.actorUserId !== userId ||
            row.policyVersion !== policy.version || row.documentSha256 !== policy.sha256 ||
            row.documentText !== policy.text || !['WEB', 'NATIVE'].includes(row.channel) ||
            !(row.acceptedAt instanceof Date) || !Number.isFinite(row.acceptedAt.getTime()))
            throw new ConflictException('Provider fee acceptance requires review.');
        return { id: row.id, policyVersion: row.policyVersion, documentSha256: row.documentSha256,
            acceptedAt: row.acceptedAt.toISOString(), channel: row.channel };
    }
    async status(userId: string) {
        const policy=this.document();
        return this.db.$transaction(async tx => {
            if (policy.version === customerChargeTerms().version) await assertSandboxDatabase(tx,this.config);
            const contractorId = await this.owner(tx, userId, false);
            return { ...policy, expectedActorId: userId,
                acceptance: await this.receipt(tx, contractorId, userId, policy), settlementActivated: false as const };
        });
    }
    async accept(userId: string, body: unknown) {
        const policy=this.document();
        const keys = ['expectedActorId', 'version', 'sha256', 'accepted', 'channel'];
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).length !== keys.length || keys.some(k => !Object.prototype.hasOwnProperty.call(body, k)) ||
            Object.keys(body).some(k => !keys.includes(k)))
            throw new BadRequestException('Explicit current provider fee acceptance is required.');
        const input = body as Record<string, unknown>;
        if (!uuid(userId) || !uuid(input.expectedActorId) || input.accepted !== true || !['WEB', 'NATIVE'].includes(input.channel as string))
            throw new BadRequestException('Explicit current provider fee acceptance is required.');
        if (input.expectedActorId !== userId) throw new ConflictException('Your active account changed. Review the fees again.');
        if (input.version !== policy.version || input.sha256 !== policy.sha256)
            throw new ConflictException('The fee disclosure changed. Reload and review it before accepting.');
        return this.db.$transaction(async tx => {
            if (policy.version === customerChargeTerms().version) await assertSandboxDatabase(tx,this.config);
            const contractorId = await this.owner(tx, userId, true);
            const prior = await this.receipt(tx, contractorId, userId, policy);
            if (prior) return prior;
            await tx.$executeRaw(Prisma.sql`INSERT INTO provider_fee_acceptances
                (id, "contractorId", "actorUserId", "policyVersion", "documentSha256", "documentText", channel)
                VALUES (${randomUUID()}, ${contractorId}, ${userId}, ${policy.version},
                    ${policy.sha256}, ${policy.text}, ${input.channel as string})`);
            const saved = await this.receipt(tx, contractorId, userId, policy);
            if (!saved) throw new ConflictException('Provider fee acceptance could not be verified.');
            return saved;
        }, { timeout: 10000 });
    }
}
