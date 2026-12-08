import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

type Review = {
    reviewId: string; originalCommissionPence: number; commissionPence: number; commissionVatPence: number;
    grossPence: number; refundedPence: number; lostPrincipalPence: number;
    retainedProcessingFeePence: number; disputeFeePence: number;
};
const unavailable = () => new ConflictException('A confirmed completion and verified company billing identity are required for this sandbox preview.');

async function billingSnapshot(tx: Prisma.TransactionClient, paymentId: string, acceptedOwner: string) {
    const payment = await tx.servicePayment.findUniqueOrThrow({ where: { id: paymentId }, select: {
        contractor: { select: { userId: true } }, job: { select: { id:true, serviceType:true, completedAt:true, confirmedAt:true } },
    } });
    const job = payment.job;
    if (payment.contractor.userId !== acceptedOwner || !job.completedAt || !job.confirmedAt || job.confirmedAt < job.completedAt || job.confirmedAt > new Date()) throw unavailable();
    const dealer = await tx.dealerProfile.findUnique({ where: { userId: payment.contractor.userId }, select: {
        isVerified:true, deletedAt:true, registrationNumber:true, user:{ select:{ deletedAt:true } },
        kyc:{ select:{ status:true, businessType:true, companyHouseName:true, companyRegistrationNumber:true, businessRegisteredAddress:true } },
    } });
    const k = dealer?.kyc;
    if (!dealer?.isVerified || dealer.deletedAt || dealer.user.deletedAt || k?.status !== 'APPROVED' ||
        k.businessType !== 'PRIVATE_LIMITED' || !k.companyHouseName.trim() || !k.businessRegisteredAddress.trim() ||
        !k.companyRegistrationNumber.trim() || (dealer.registrationNumber &&
        dealer.registrationNumber.trim().toUpperCase() !== k.companyRegistrationNumber.trim().toUpperCase())) throw unavailable();
    return {
        issuer: { name:'CARMAZIUM LTD', companyNumber:'17053307', address:'181 Hunters Road, Birmingham, B19 1ES, United Kingdom', contact:'info@carmazium.com' },
        customer: { name:k.companyHouseName.trim(), companyNumber:k.companyRegistrationNumber.trim(), address:k.businessRegisteredAddress.trim() },
        ownerId:acceptedOwner, jobId:job.id, service:job.serviceType, completedAt:job.completedAt.toISOString(), confirmedAt:job.confirmedAt.toISOString(),
    };
}

/** Caller holds the booking and payment locks. Original and any first credit commit together. */
export async function appendCommissionPreviews(tx: Prisma.TransactionClient, paymentId: string, actorId: string, review: Review) {
    const policy = await tx.servicePaymentFeePolicy.findUnique({ where:{ paymentId }, select:{ testMode:true, acceptanceId:true, acceptance:{select:{actorUserId:true}}, payment:{select:{contractor:{select:{userId:true}}}} } });
    if (!policy?.testMode || review.commissionVatPence !== 0 || review.commissionPence < 0 ||
        review.commissionPence > review.originalCommissionPence || !review.originalCommissionPence) throw unavailable();
    if (policy.payment.contractor.userId !== policy.acceptance.actorUserId) throw unavailable();
    const history = () => tx.serviceCommissionPreview.findMany({ where:{ paymentId }, orderBy:{ revision:'asc' } });
    const rows = await history();
    const original = rows[0];
    if (original && original.amountPence !== review.originalCommissionPence) throw unavailable();
    const parties = original ? (original.snapshot as Prisma.JsonObject).parties : await billingSnapshot(tx,paymentId,policy.acceptance.actorUserId);
    if (!parties || (parties as Prisma.JsonObject).ownerId !== policy.acceptance.actorUserId) throw unavailable();
    const snapshot = {
        parties, sandbox:true, currency:'gbp', commissionBasisPoints:900, commissionVatPence:0,
        description:'Trade Exchange service booking commission', acceptanceId:policy.acceptanceId,
        grossPence:review.grossPence, refundedPence:review.refundedPence, lostPrincipalPence:review.lostPrincipalPence,
        excludedCosts:{ retainedProcessingFeePence:review.retainedProcessingFeePence, disputeFeePence:review.disputeFeePence },
    };
    const append = async (kind: string, amountPence: number, balancePence: number) => {
        const revision = rows.length + 1;
        rows.push(await tx.serviceCommissionPreview.create({ data:{
            number:'TEST-' + randomUUID(), paymentId, revision, originalNumber:rows[0]?.number ?? null,
            kind, amountPence, balancePence, actorId, reviewId:review.reviewId, snapshot,
        } }));
    };
    if (!original) await append('INVOICE',review.originalCommissionPence,review.originalCommissionPence);
    const delta = review.commissionPence - rows[rows.length-1].balancePence;
    if (delta) await append(delta < 0 ? 'CREDIT' : 'ADDITIONAL_CHARGE',delta,review.commissionPence);
    return rows;
}
