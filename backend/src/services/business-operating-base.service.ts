import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { requestedDealerWorkspace } from '../dealers/dealer-workspace-context';
import { KycDocumentsService } from '../dealers/kyc-documents.service';
import { operatingPostcode } from './marketplace-discovery';
import { requireMarketplaceAddress } from './marketplace-address';

type Client = PrismaService | Prisma.TransactionClient;
type AddressSource = 'BUSINESS_ADDRESS' | 'KYC_TRADING_ADDRESS';
/** Internal transient authority snapshot. Never serialize into a public response. */
export type ApprovedOperatingBase = {
    businessId: string; revision: number; submissionId: string;
    point: { latitude: number; longitude: number; accuracyMetres: number };
};
type SubmissionInput = {
    expectedRevision: number; addressSource: AddressSource; latitude: number; longitude: number;
    accuracyMetres: number; capturedAt: string; firstPartyAtPremises: true; useExistingPrivateAddressProof: true;
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const canonicalJsonValue = (value: any): any => Array.isArray(value) ? value.map(canonicalJsonValue) :
    value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJsonValue(value[key])])) : value;
const conflict = () => new ConflictException('The operating-base source or review changed. Reload and review the current business evidence.');

/** Private shared-business location authority. Does not publish services,
 * toggle activation flags, expose public locations or alter accepted jobs. */
@Injectable()
export class BusinessOperatingBaseService {
    constructor(private readonly db: PrismaService, private readonly documents: KycDocumentsService,
        @Optional() private readonly config?: ConfigService) {}

    private async context(userId: string, capabilityId: string, admin: boolean, client: Client = this.db) {
        const actor = await client.user.findUnique({ where: { id: userId }, select: { role: true, deletedAt: true } });
        if (!actor || actor.deletedAt || (admin && actor.role !== 'ADMIN')) throw new ForbiddenException('Current account authority is required.');
        const capability = await client.contractorCapability.findUnique({
            where: { id: capabilityId },
            select: { id: true, contractor: { select: { userId: true, deletedAt: true,
                user: { select: { deletedAt: true, dealerProfile: { include: { kyc: true } } } },
            } } },
        });
        if (!capability) throw new NotFoundException('Provider application not found.');
        const business = capability.contractor.user.dealerProfile;
        if (!business || business.deletedAt || capability.contractor.deletedAt || capability.contractor.user.deletedAt) {
            throw new ForbiddenException('A current shared business profile is required.');
        }
        if (!admin && (business.userId !== userId ||
            requestedDealerWorkspace(userId) !== 'dealer:' + business.id)) {
            throw new ForbiddenException('Only the selected business owner can manage its operating base.');
        }
        return business;
    }

    private input(value: unknown, keys: string[]): Record<string, any> {
        if (!value || typeof value !== 'object' || Array.isArray(value) ||
            Object.keys(value).some(key => !keys.includes(key))) throw new BadRequestException('Unsupported operating-base fields.');
        return value as Record<string, any>;
    }
    private revision(value: unknown): number {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value >= 2147483647) {
            throw new BadRequestException('A valid current business revision is required.');
        }
        return value;
    }
    private capture(input: SubmissionInput, now = new Date()) {
        const finite = (value: unknown, min: number, max: number) =>
            typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
        if (!finite(input.latitude, 49, 61) || !finite(input.longitude, -9, 2.5) ||
            !finite(input.accuracyMetres, 1, 100)) throw new BadRequestException('Provide a UK device position with reported accuracy from 1 to 100 metres.');
        if (input.firstPartyAtPremises !== true || input.useExistingPrivateAddressProof !== true) {
            throw new BadRequestException('Confirm this is a first-party device reading captured at the premises and use your existing private address proof.');
        }
        if (typeof input.capturedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(input.capturedAt)) {
            throw new BadRequestException('Provide a valid UTC capture time.');
        }
        const capturedAt = new Date(input.capturedAt);
        const canonical = input.capturedAt.replace(/(?:\.(\d{1,3}))?Z$/, (_match, ms) => '.' + (ms ?? '').padEnd(3, '0') + 'Z');
        if (!Number.isFinite(capturedAt.getTime()) || capturedAt.toISOString() !== canonical || capturedAt.getTime() < now.getTime() - 15 * 60_000 ||
            capturedAt.getTime() > now.getTime() + 30_000) throw new BadRequestException('The device position must be captured within the last 15 minutes.');
        return capturedAt;
    }
    private proofReview(business: any): Record<string, any> | null {
        const statuses = business.kyc?.documentStatuses;
        if (statuses != null && (typeof statuses !== 'object' || Array.isArray(statuses))) {
            throw new BadRequestException('The private address proof review state is invalid.');
        }
        const review = statuses?.proofOfAddress;
        if (review == null) return null;
        if (typeof review !== 'object' || Array.isArray(review) || !['PENDING', 'APPROVED', 'REJECTED'].includes(review.status) ||
            (review.note != null && typeof review.note !== 'string')) {
            throw new BadRequestException('The private address proof review state is invalid.');
        }
        if (review.status === 'REJECTED') throw new BadRequestException('The current private address proof was rejected. Correct it before submitting an operating base.');
        return review;
    }
    private proof(business: any): string {
        this.proofReview(business);
        const path = business.kyc?.proofOfAddressPath;
        const prefix = business.id + '/proofOfAddress/';
        if (typeof path !== 'string' || !path.startsWith(prefix) ||
            !/^[a-f0-9-]{36}\.(?:pdf|jpg|jpeg|png|webp)$/i.test(path.slice(prefix.length))) {
            throw new BadRequestException('Upload a private proof of address to this existing business verification record first.');
        }
        return path;
    }
    private source(business: any, addressSource: AddressSource) {
        if (!['BUSINESS_ADDRESS', 'KYC_TRADING_ADDRESS'].includes(addressSource)) throw new BadRequestException('Choose an existing business address source.');
        const address = (addressSource === 'BUSINESS_ADDRESS' ? business.businessAddress : business.kyc?.tradingAddress)?.trim();
        const postcode = operatingPostcode(address ?? null);
        if (!address || !postcode) throw new BadRequestException('The selected existing business address needs one valid UK postcode.');
        requireMarketplaceAddress(address, postcode, 'Operating base');
        const evidencePath = this.proof(business);
        return { sourceAddressHash: hash(JSON.stringify({ addressSource, address })),
            evidencePath, evidenceVersion: hash(JSON.stringify({ path: evidencePath, review: canonicalJsonValue(this.proofReview(business)) })) };
    }
    private current(submission: any, business: any): boolean {
        if (submission.withdrawal || submission.dealerProfileId !== business.id || submission.revision !== business.operatingBaseRevision) return false;
        try {
            const current = this.source(business, submission.addressSource);
            return current.sourceAddressHash === submission.sourceAddressHash &&
                current.evidencePath === submission.evidencePath && current.evidenceVersion === submission.evidenceVersion;
        } catch { return false; }
    }
    private reviewVersion(submission: any) {
        return hash(JSON.stringify([submission.id, submission.dealerProfileId, submission.revision,
            submission.addressSource, submission.sourceAddressHash, String(submission.latitude), String(submission.longitude),
            String(submission.accuracyMetres), submission.capturedAt.toISOString(), submission.evidenceVersion]));
    }
    private view(submission: any, business: any) {
        const current = this.current(submission, business);
        return {
            id: submission.id, revision: submission.revision, addressSource: submission.addressSource,
            status: submission.withdrawal ? 'WITHDRAWN' : current ? submission.review?.decision ?? 'UNVERIFIED' : 'STALE',
            withdrawal: submission.withdrawal ? { withdrawnById: submission.withdrawal.withdrawnById,
                withdrawnAt: submission.withdrawal.withdrawnAt, reason: submission.withdrawal.reason,
                revokedRevision: submission.withdrawal.revokedRevision } : null,
            point: { latitude: Number(submission.latitude), longitude: Number(submission.longitude),
                accuracyMetres: Number(submission.accuracyMetres), capturedAt: submission.capturedAt, source: submission.pointSource },
            submittedAt: submission.submittedAt, submittedById: submission.submittedById,
            reviewVersion: this.reviewVersion(submission),
            review: submission.review ? { decision: submission.review.decision, reviewedById: submission.review.reviewedById,
                reviewedAt: submission.review.reviewedAt, note: submission.review.note } : null,
        };
    }
    private async lockedContext(userId: string, capabilityId: string, admin: boolean, businessId: string, tx: Prisma.TransactionClient) {
        // KYC writers take their own row lock before the invalidation trigger
        // locks this profile. Never also lock KYC here in the opposite order.
        await tx.$queryRaw(Prisma.sql`SELECT id FROM dealer_profiles WHERE id = ${businessId} FOR UPDATE`);
        const business = await this.context(userId, capabilityId, admin, tx);
        if (business.id !== businessId) throw conflict();
        return business;
    }

    async get(userId: string, capabilityId: string, admin = false) {
        const initial = await this.context(userId, capabilityId, admin);
        const submissions = await this.db.businessOperatingBaseSubmission.findMany({
            where: { dealerProfileId: initial.id }, orderBy: { revision: 'desc' }, take: 20, include: { review: true, withdrawal: true },
        });
        const business = await this.context(userId, capabilityId, admin);
        if (business.id !== initial.id) throw conflict();
        let privateProofAvailable = false;
        try { this.proof(business); privateProofAvailable = true; } catch {}
        return { businessId: business.id, currentRevision: business.operatingBaseRevision,
            // Global feature activation only; approval, publication and other gates remain separate.
            radiusCoverageEnabled: this.config?.get('TRADEXCHANGE_BASE_RADIUS_COVERAGE_ENABLED') === 'true',
            addresses: { BUSINESS_ADDRESS: business.businessAddress, KYC_TRADING_ADDRESS: business.kyc?.tradingAddress ?? null },
            privateProofAvailable, submissions: submissions.map(submission => this.view(submission, business)) };
    }

    async submit(userId: string, capabilityId: string, value: unknown) {
        const input = this.input(value, ['expectedRevision', 'addressSource', 'latitude', 'longitude', 'accuracyMetres',
            'capturedAt', 'firstPartyAtPremises', 'useExistingPrivateAddressProof']) as SubmissionInput;
        const expectedRevision = this.revision(input.expectedRevision);
        this.capture(input);
        const initial = await this.context(userId, capabilityId, false);
        return this.db.$transaction(async tx => {
            const business = await this.lockedContext(userId, capabilityId, false, initial.id, tx);
            if (business.operatingBaseRevision !== expectedRevision) throw conflict();
            const submittedAt = new Date();
            const capturedAt = this.capture(input, submittedAt);
            const source = this.source(business, input.addressSource);
            const current = await tx.dealerProfile.update({ where: { id: business.id },
                data: { operatingBaseRevision: { increment: 1 } } });
            const submission = await tx.businessOperatingBaseSubmission.create({
                data: { dealerProfileId: business.id, revision: current.operatingBaseRevision,
                    addressSource: input.addressSource, ...source, latitude: input.latitude, longitude: input.longitude,
                    accuracyMetres: input.accuracyMetres, capturedAt, submittedAt, submittedById: userId },
                include: { review: true, withdrawal: true },
            });
            return this.view(submission, { ...business, operatingBaseRevision: current.operatingBaseRevision });
        });
    }

    async review(adminId: string, capabilityId: string, submissionId: string, value: unknown) {
        const input = this.input(value, ['expectedRevision', 'expectedReviewVersion', 'decision', 'evidenceReviewed', 'pointCorroborated', 'reviewNote']);
        const expectedRevision = this.revision(input.expectedRevision);
        if (!['APPROVED', 'REJECTED'].includes(input.decision) || input.evidenceReviewed !== true ||
            (input.decision === 'APPROVED' && input.pointCorroborated !== true) ||
            typeof input.reviewNote !== 'string' || input.reviewNote.trim().length < 10 || input.reviewNote.trim().length > 1000 ||
            typeof input.expectedReviewVersion !== 'string' || !/^[a-f0-9]{64}$/.test(input.expectedReviewVersion)) {
            throw new BadRequestException('Review the current evidence and corroborate an approved point, with a review note and version.');
        }
        const initial = await this.context(adminId, capabilityId, true);
        try {
            return await this.db.$transaction(async tx => {
                const business = await this.lockedContext(adminId, capabilityId, true, initial.id, tx);
                const submission = await tx.businessOperatingBaseSubmission.findFirst({
                    where: { id: submissionId, dealerProfileId: business.id }, include: { review: true, withdrawal: true },
                });
                if (!submission) throw new NotFoundException('Operating-base submission not found on this business.');
                if (submission.review || expectedRevision !== business.operatingBaseRevision ||
                    !this.current(submission, business) || input.expectedReviewVersion !== this.reviewVersion(submission)) throw conflict();
                const review = await tx.businessOperatingBaseReview.create({ data: { submissionId: submission.id,
                    decision: input.decision, reviewedById: adminId, note: input.reviewNote.trim() } });
                return this.view({ ...submission, review }, business);
            });
        } catch (error: any) {
            if (['P2002', 'P2034', '40P01'].includes(error?.code)) throw conflict();
            throw error;
        }
    }

    async withdraw(adminId: string, capabilityId: string, submissionId: string, value: unknown) {
        const input = this.input(value, ['expectedRevision', 'expectedReviewVersion', 'reason']);
        const expectedRevision = this.revision(input.expectedRevision);
        if (typeof input.expectedReviewVersion !== 'string' || !/^[a-f0-9]{64}$/.test(input.expectedReviewVersion) ||
            typeof input.reason !== 'string' || input.reason.trim().length < 10 || input.reason.trim().length > 1000) {
            throw new BadRequestException('Provide the current review version and a withdrawal reason of 10 to 1000 characters.');
        }
        const initial = await this.context(adminId, capabilityId, true);
        try {
            return await this.db.$transaction(async tx => {
                const business = await this.lockedContext(adminId, capabilityId, true, initial.id, tx);
                const submission = await tx.businessOperatingBaseSubmission.findFirst({
                    where: { id: submissionId, dealerProfileId: business.id }, include: { review: true, withdrawal: true },
                });
                if (!submission) throw new NotFoundException('Operating-base submission not found on this business.');
                if (submission.review?.decision !== 'APPROVED' || submission.withdrawal ||
                    expectedRevision !== business.operatingBaseRevision || !this.current(submission, business) ||
                    input.expectedReviewVersion !== this.reviewVersion(submission)) throw conflict();
                const updated = await tx.dealerProfile.update({ where: { id: business.id },
                    data: { operatingBaseRevision: { increment: 1 } } });
                const withdrawal = await tx.businessOperatingBaseWithdrawal.create({
                    data: { submissionId: submission.id, submissionRevision: submission.revision,
                        revokedRevision: updated.operatingBaseRevision, expectedReviewVersion: input.expectedReviewVersion,
                        withdrawnById: adminId, reason: input.reason.trim() },
                });
                return { businessId: business.id, currentRevision: updated.operatingBaseRevision,
                    submission: this.view({ ...submission, withdrawal }, { ...business, operatingBaseRevision: updated.operatingBaseRevision }) };
            });
        } catch (error: any) {
            if (['P2002', 'P2034', '40P01'].includes(error?.code)) throw conflict();
            throw error;
        }
    }

    /**
     * Internal, bounded snapshot of approved base authority; no public DTO or owner impersonation.
     * This performs ONE SQL statement and takes NO row locks. Browsing callers get a normal
     * database snapshot. Admission callers MUST pass their transaction after taking the agreed
     * canonical business/source locks, then stamp/recheck revision before their write commits.
     * Core KYC, capability, payout and publication eligibility remain independent requirements.
     */
    async resolveApprovedBases(businessIds: readonly string[], client: Client = this.db): Promise<Map<string, ApprovedOperatingBase>> {
        if (!Array.isArray(businessIds) || businessIds.length > 100 ||
            businessIds.some(id => typeof id !== 'string' || !id || id.length > 128 || id.trim() !== id)) {
            throw new BadRequestException('Provide at most 100 canonical business identifiers.');
        }
        const ids = [...new Set(businessIds)];
        const approved = new Map<string, ApprovedOperatingBase>();
        if (!ids.length) return approved;
        const rows = await client.$queryRaw<Array<{ business: any; submission: any }>>(Prisma.sql`
            SELECT jsonb_build_object(
                'id', b.id, 'operatingBaseRevision', b."operatingBaseRevision", 'businessAddress', b."businessAddress",
                'kyc', jsonb_build_object('tradingAddress', k."tradingAddress", 'proofOfAddressPath', k."proofOfAddressPath",
                    'documentStatuses', k."documentStatuses")) AS business,
                jsonb_build_object('id', s.id, 'dealerProfileId', s."dealerProfileId", 'revision', s.revision,
                    'addressSource', s."addressSource", 'sourceAddressHash', s."sourceAddressHash",
                    'evidencePath', s."evidencePath", 'evidenceVersion', s."evidenceVersion",
                    'latitude', s.latitude, 'longitude', s.longitude, 'accuracyMetres', s."accuracyMetres") AS submission
            FROM dealer_profiles b
            JOIN users u ON u.id = b."userId" AND u."deletedAt" IS NULL
            JOIN dealer_kycs k ON k."dealerProfileId" = b.id
            JOIN business_operating_base_submissions s ON s."dealerProfileId" = b.id AND s.revision = b."operatingBaseRevision"
            JOIN business_operating_base_reviews r ON r."submissionId" = s.id AND r.decision = 'APPROVED'
            WHERE b.id IN (${Prisma.join(ids)}) AND b."deletedAt" IS NULL
                AND NOT EXISTS (SELECT 1 FROM business_operating_base_withdrawals w WHERE w."submissionId" = s.id)
            ORDER BY b.id`);
        for (const { business, submission } of rows) {
            if (!this.current(submission, business)) continue;
            approved.set(business.id, { businessId: business.id, revision: submission.revision, submissionId: submission.id,
                point: { latitude: Number(submission.latitude), longitude: Number(submission.longitude),
                    accuracyMetres: Number(submission.accuracyMetres) } });
        }
        return approved;
    }

    async proofPreview(userId: string, capabilityId: string, submissionId: string, admin = false) {
        const initial = await this.context(userId, capabilityId, admin);
        const submission = await this.db.businessOperatingBaseSubmission.findFirst({
            where: { id: submissionId, dealerProfileId: initial.id }, include: { withdrawal: true },
        });
        if (!submission) throw new NotFoundException('Operating-base submission not found on this business.');
        if (!this.current(submission, initial)) throw conflict();
        const url = await this.documents.signPath(submission.evidencePath);
        // Signing is external work: membership/role, business binding and proof
        // may have changed while it yielded. Do not return a stale private URL.
        const current = await this.context(userId, capabilityId, admin);
        if (current.id !== initial.id || !this.current(submission, current)) throw conflict();
        if (!url) throw new ServiceUnavailableException('Private address proof is currently unavailable.');
        return { url };
    }
}
