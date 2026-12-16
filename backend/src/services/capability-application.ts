import { BadRequestException, ConflictException } from '@nestjs/common';
import { CapabilityStatus, Prisma, ServiceType } from '@prisma/client';

type CapabilityDb = Pick<Prisma.TransactionClient, 'contractorCapability'>;

/** Caller owns/authorises the existing profile. Never change account role, KYC or identity.
 * A reapplication can transition REJECTED -> PENDING only at the version the caller read.
 * Concurrent admin approvals/suspensions must win over a stale application request.
 */
export async function applyExistingProfileCapability(
    db: CapabilityDb, contractorId: string, serviceType: ServiceType, approvedIsConflict = false,
) {
    if (![ServiceType.DELIVERY, ServiceType.INSPECTION].includes(serviceType as any)) {
        throw new BadRequestException('This service is not available for provider applications.');
    }
    const where = { contractorId_serviceType: { contractorId, serviceType } };
    const checkCurrent = (capability: Awaited<ReturnType<typeof db.contractorCapability.findUnique>>, changed = false) => {
        if (!capability) throw new ConflictException('The service application changed. Reload and try again.');
        if (capability.status === CapabilityStatus.SUSPENDED) {
            throw new ConflictException('This service capability is suspended. Contact CarMazium support or an administrator.');
        }
        if (capability.status === CapabilityStatus.APPROVED && approvedIsConflict) {
            throw new ConflictException('You are already approved for this service.');
        }
        if (![CapabilityStatus.PENDING, CapabilityStatus.APPROVED].includes(capability.status as any)) {
            throw new ConflictException('The service application changed. Reload before reapplying.');
        }
        return { capability, changed };
    };
    const existing = await db.contractorCapability.findUnique({ where });
    if (!existing) {
        try {
            const capability = await db.contractorCapability.create({ data: { contractorId, serviceType } });
            return checkCurrent(capability, true);
        } catch (error) {
            // Concurrent first applications share the existing unique capability.
            // Other storage errors are not successful applications.
            if ((error as { code?: string })?.code !== 'P2002') throw error;
            return checkCurrent(await db.contractorCapability.findUnique({ where }));
        }
    }
    if (existing.status !== CapabilityStatus.REJECTED) return checkCurrent(existing);
    const result = await db.contractorCapability.updateMany({
        where: { id: existing.id, status: CapabilityStatus.REJECTED, updatedAt: existing.updatedAt },
        data: {
            status: CapabilityStatus.PENDING, appliedAt: new Date(),
            reviewedAt: null, reviewedById: null, reviewNote: null,
            verificationCompletedAt: null, verificationExpiresAt: null,
            verificationReminder30SentAt: null, verificationReminder7SentAt: null,
            ...(existing.verificationStatus === 'VERIFIED' ? { verificationStatus: 'IN_REVIEW' } : {}),
        },
    });
    return checkCurrent(await db.contractorCapability.findUnique({ where }), result.count === 1);
}
