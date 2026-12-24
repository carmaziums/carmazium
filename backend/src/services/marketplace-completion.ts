import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';

const TTL_MS = 15 * 60_000;
const codeHash = (code: string, salt: string) => scryptSync(code, salt, 32).toString('hex');
const lockJob = (tx: Prisma.TransactionClient, jobId: string) => tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${jobId} FOR UPDATE`);

/** Return a fresh code only to the customer. Never persist or log its plaintext. */
export async function issueCompletionCode(db: PrismaService, userId: string, jobId: string, permissions?: ServiceCustomerPermissionsService) {
    const code = String(randomInt(10_000_000, 100_000_000)), salt = randomBytes(16).toString('hex');
    const hash = codeHash(code, salt);
    const expiresAt = await db.$transaction(async tx => {
        const actor = permissions ? await permissions.job(userId, 'BOOK', jobId, tx) : null;
        const customerId = actor?.customerId ?? userId;
        await lockJob(tx, jobId);
        const job = await tx.serviceJob.findUnique({ where: { id: jobId }, include: { marketplaceBooking: true, payment: true } });
        if (!job || job.customerId !== customerId) throw new NotFoundException('Booking not found.');
        if (job.marketplaceBooking?.completionPolicyVersion !== 1 || job.status !== 'IN_PROGRESS' || job.payment?.status !== 'PAID' || job.completedAt || job.confirmedAt)
            throw new ConflictException('A completion code is only available for paid work in progress.');
        const [limits] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT COUNT(*)::int AS count, MAX("createdAt") AS latest,
            COALESCE(SUM(attempts), 0)::int AS attempts FROM marketplace_completion_challenges WHERE "jobId" = ${jobId}`);
        const now = new Date();
        if (limits.count >= 20 || limits.attempts >= 20) throw new ConflictException('Completion-code limit reached. Contact support; payment remains protected.');
        if (limits.latest && now.getTime() - new Date(limits.latest).getTime() < 60_000)
            throw new ConflictException('Wait one minute before replacing the completion code.');
        await tx.$executeRaw(Prisma.sql`UPDATE marketplace_completion_challenges SET "revokedAt" = ${now}
            WHERE "jobId" = ${jobId} AND "revokedAt" IS NULL AND "consumedAt" IS NULL`);
        const expiry = new Date(now.getTime() + TTL_MS);
        await tx.$executeRaw(Prisma.sql`INSERT INTO marketplace_completion_challenges
            (id, "jobId", "customerId", salt, hash, "expiresAt", "createdAt")
            VALUES (${randomUUID()}, ${jobId}, ${customerId}, ${salt}, ${hash}, ${expiry}, ${now})`);
        if (actor) await permissions!.audit(tx, actor, 'CUSTOMER_COMPLETION_CODE_ISSUED', jobId);
        return expiry;
    });
    return { code, expiresAt: expiresAt.toISOString() };
}

export type CompletionProofInput = { completionCode?: string; completionSummary?: string; completionEvidenceIds?: string[] };

/** Failed attempts commit; successful consumption, proof and completion share the job lock. */
export async function completeWithProof(db: PrismaService, contractorId: string, jobId: string, actorId: string | undefined,
    input: CompletionProofInput, complete: (tx: Prisma.TransactionClient) => Promise<{ count: number }>) {
    if (typeof input.completionCode !== 'string' || !/^\d{8}$/.test(input.completionCode) || typeof input.completionSummary !== 'string' ||
        input.completionSummary.trim().length < 10 || input.completionSummary.length > 4000 ||
        !Array.isArray(input.completionEvidenceIds) || input.completionEvidenceIds.length < 1 || input.completionEvidenceIds.length > 10 ||
        input.completionEvidenceIds.some(id => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) ||
        new Set(input.completionEvidenceIds).size !== input.completionEvidenceIds.length)
        throw new BadRequestException('Enter the eight-digit customer code, a completion summary and one to ten uploaded evidence files.');
    const result = await db.$transaction(async tx => {
        await lockJob(tx, jobId);
        const job = await tx.serviceJob.findUnique({ where: { id: jobId }, include: { marketplaceBooking: true, payment: true, contractor: true } });
        if (!job || job.contractorId !== contractorId) throw new NotFoundException('Booking not found.');
        const actor = actorId ?? job.contractor!.userId;
        if (job.marketplaceBooking?.completionPolicyVersion !== 1 || job.status !== 'IN_PROGRESS' || job.payment?.status !== 'PAID' || job.completedAt || job.confirmedAt)
            throw new ConflictException('This booking cannot be completed in its current state.');
        const now = new Date();
        const [challenge] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT * FROM marketplace_completion_challenges
            WHERE "jobId" = ${jobId} AND "revokedAt" IS NULL AND "consumedAt" IS NULL ORDER BY "createdAt" DESC LIMIT 1`);
        const [limits] = await tx.$queryRaw<any[]>(Prisma.sql`SELECT COALESCE(SUM(attempts), 0)::int AS attempts
            FROM marketplace_completion_challenges WHERE "jobId" = ${jobId}`);
        if (!challenge || challenge.customerId !== job.customerId || new Date(challenge.expiresAt) <= now || challenge.attempts >= 5 || limits.attempts >= 20)
            return { error: 'The completion code expired or reached its attempt limit. Ask the customer for a new code, or contact support.' };
        const actual = Buffer.from(codeHash(input.completionCode!, challenge.salt), 'hex');
        const expected = Buffer.from(challenge.hash, 'hex');
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
            await tx.$executeRaw(Prisma.sql`UPDATE marketplace_completion_challenges SET attempts = attempts + 1 WHERE id = ${challenge.id}`);
            return { error: 'The completion code is incorrect.' };
        }
        const evidence = await tx.$queryRaw<any[]>(Prisma.sql`SELECT id, kind FROM service_case_entries WHERE
            scope = 'COMPLETION' AND "entityId" = ${jobId} AND "storagePath" IS NOT NULL
            AND id IN (${Prisma.join(input.completionEvidenceIds!)}) FOR SHARE`);
        if (evidence.length !== input.completionEvidenceIds!.length ||
            (job.serviceType !== 'INSPECTION' && !evidence.some(e => e.kind === 'PHOTO')))
            throw new BadRequestException('Choose uploaded completion evidence for this booking. Transport requires a handover photo.');
        const changed = await complete(tx);
        if (changed.count !== 1) throw new ConflictException('The booking changed before completion.');
        await tx.$executeRaw(Prisma.sql`UPDATE marketplace_completion_challenges SET "consumedAt" = ${now} WHERE id = ${challenge.id}`);
        await tx.$executeRaw(Prisma.sql`INSERT INTO marketplace_completion_proofs
            ("jobId", "challengeId", "actorUserId", summary, "evidenceIds", "createdAt") VALUES
            (${jobId}, ${challenge.id}, ${actor}, ${input.completionSummary!.trim()}, ${JSON.stringify(input.completionEvidenceIds)}::jsonb, ${now})`);
        return { count: 1 };
    });
    if ('error' in result) throw new ConflictException(result.error);
    return result;
}
