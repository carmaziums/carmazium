import { ConflictException } from '@nestjs/common';
import { Prisma, ServiceType } from '@prisma/client';
import { londonMinuteToUtc } from './marketplace-reservation-calendar';

/** Called inside every legacy acceptance transaction, including while new marketplace creation is paused.
 * Shares its capability lock with direct holds/conversions; historical jobs are not rewritten. */
export async function lockLegacyServiceCapacity(tx: Prisma.TransactionClient, contractorId: string, serviceType: ServiceType, requestedFor: Date | null) {
    const caps = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT id FROM contractor_capabilities WHERE "contractorId" = ${contractorId} AND "serviceType" = ${serviceType}::"service_type" FOR UPDATE`);
    if (!caps[0]) throw new ConflictException('Provider capability is unavailable.');
    const date = requestedFor ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(requestedFor) : null;
    const protectedRows = await tx.$queryRaw<{ capacityLimit: number; jobId: string | null }[]>(Prisma.sql`
        SELECT h."capacityLimit", b."jobId" FROM marketplace_capacity_holds h
        JOIN marketplace_quotation_snapshots q ON q.id = h."quotationId"
        JOIN service_offering_revisions r ON r.id = q."revisionId"
        LEFT JOIN marketplace_capacity_cancellations x ON x."holdId" = h.id
        LEFT JOIN marketplace_bookings b ON b."holdId" = h.id
        LEFT JOIN service_jobs j ON j.id = b."jobId"
        WHERE r."capabilityId" = ${caps[0].id}
        AND (${date}::date IS NULL OR h."serviceDate" = ${date}::date)
        AND ((b."jobId" IS NULL AND x."holdId" IS NULL AND h."expiresAt" > CURRENT_TIMESTAMP)
            OR j.status::text IN ('ACCEPTED','PAID','IN_PROGRESS','DISPUTED'))`);
    if (!protectedRows.length) return;
    if (!date) throw new ConflictException('Choose a service date before accepting work while capacity is reserved.');
    const start = londonMinuteToUtc(date, 0)!, end = londonMinuteToUtc(date, 1440)!;
    const jobs = await tx.serviceJob.count({ where: { contractorId, serviceType,
        status: { in: ['ACCEPTED', 'PAID', 'IN_PROGRESS', 'DISPUTED'] },
        OR: [{ requestedFor: null }, { requestedFor: { gte: start, lt: end } }] } });
    const occupied = jobs + protectedRows.filter(r => !r.jobId).length;
    if (occupied >= Math.min(...protectedRows.map(r => r.capacityLimit)))
        throw new ConflictException('This provider has no remaining capacity for the selected service date.');
}
