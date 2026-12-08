import { matchConnectPayout } from '../payments/connect-payout-match';
import { refundWriteDeadline } from '../payments/sandbox-customer-refund';
import { refundExecutionEnabled } from '../payments/service-payment-fee-accounting';
import { commissionPreviews, prepareCommissionPreviews, supplierReceipts, recordSupplierReceipt, reviewPaymentAdjustments, reconcileServicePaymentFeeEvidence } from '../payments/service-payment-fee-accounting';
import { refundHistory, verifiedCustomerRefundRows, confirmedSandboxRefundReplay, executeSandboxCustomerRefund, customerSettlementReview, recordSandboxDisputeReversal, assertUntransferred, customerSettlementRows, assertSandboxPayment, sandboxReleasePlan, transferSandboxShare } from '../payments/service-payment-fee-accounting';
import { assertQuotationFeeSettlementReady, hasQuotationProviderFeePolicy, providerFeeSandbox } from './marketplace-fee-policy-snapshot';
import { CustomerAction, ServiceCustomerActor, ServiceCustomerPermissionsService } from './service-customer-permissions.service';
import { assertMarketplaceJobPurchase } from './marketplace-purchase';
import { prepareServiceJobVehicles } from './service-job-vehicles';
import { applyExistingProfileCapability } from './capability-application';
import { findUnboundSandboxCheckout } from './marketplace-checkout-recovery';
import { completeWithProof, issueCompletionCode } from './marketplace-completion';
import { assertServiceCheckoutBinding } from '../payments/service-checkout-receipt';
import { lockLegacyServiceCapacity } from './marketplace-legacy-capacity';
import { customerCheckoutPrice } from '../payments/service-payment-fee-accounting';
import { customerCheckoutTest, assertSandboxDatabase } from './marketplace-fee-policy-snapshot';
import { CUSTOMER_CHARGE_POLICY, customerChargeCheckoutItems, hasCustomerCharge } from './marketplace-customer-charge';
import { splitMarketplaceGross } from './marketplace-money';
import { marketplacePendingBookingStatus } from './marketplace-booking-status';
import { ServiceJobAlertsService } from './service-job-alerts.service';
import { dealerServiceEligibilityWhere, assertDealerServiceReady } from './dealer-service-eligibility';
import {
    Injectable,
    Logger,
    NotFoundException,
    ForbiddenException,
    BadRequestException,
    ConflictException,
    Optional,
    ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    Prisma,
    ServiceType,
    ServiceJobStatus,
    ServiceQuoteStatus,
    ServicePaymentStatus,
    CapabilityStatus,
    UserRole,
    InspectionOutcome,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EmailService } from '../email/email.service';
import { PaymentsService } from '../payments/payments.service';
import { resolveFrontendUrl } from '../core/frontend-url';
import {
    ServiceJobChangeDto, CreateJobDto, JobFromPurchaseDto, InspectionFromAuctionDto, CompleteJobDto, CancelJobDto, UpsertQuoteDto,
    ApplyCapabilityDto, UpdateLeadMatchingDto, UpdateJobMatchingDto, ReviewCapabilityDto, ResolveDisputeDto, CreateServiceReviewDto, JOB_SERVICE_TYPES,
} from './dto';
import { assertServiceAcceptingNewRequests } from './service-availability';
import {
    assertCapabilityVerificationReady,
    capabilityVerificationIsCurrent,
    verifiedCapabilityWhere,
} from './capability-verification';
import { TradeTeamService } from './trade-team.service';
import { parseFutureRequestedFor, postcodeArea, requireUkPostcode } from './service-validation';
import { boundedServiceLimit, decodeServiceCursor, makeServicePage } from './service-pagination';
import { resolveBusinessBuyerId } from '../dealers/dealer-access';

/**
 * Service areas that run the job/quote/payment engine, and those that are
 * enquiry-only. Typed as ServiceType[] rather than inferred: a literal array
 * infers the narrow union, and `.includes(serviceType)` then refuses the full
 * enum it is being asked about.
 */
const JOB_SERVICE_AREAS: ServiceType[] = [ServiceType.DELIVERY, ServiceType.INSPECTION];
const LEAD_SERVICE_AREAS: ServiceType[] = [ServiceType.FINANCE, ServiceType.WARRANTY];

/** Days an OPEN job accepts quotes before it expires. */
const JOB_OPEN_DAYS = 7;
/** Hours after a contractor marks COMPLETED before the customer is assumed to agree. */
const AUTO_CONFIRM_HOURS = 48;

// Use the same policy for settlement, job details and completion notices.
function needsCustomerConfirmation(details: unknown, hasPaymentPolicy: boolean): boolean {
    return hasCustomerCharge(details) || hasPaymentPolicy || hasQuotationProviderFeePolicy(details);
}
export const MAX_ACTIVE_SERVICE_JOBS_PER_CUSTOMER = 10;
const ACTIVE_CUSTOMER_JOB_STATUSES: ServiceJobStatus[] = [
    ServiceJobStatus.OPEN,
    ServiceJobStatus.ACCEPTED,
    ServiceJobStatus.PAID,
    ServiceJobStatus.IN_PROGRESS,
    ServiceJobStatus.COMPLETED,
    ServiceJobStatus.DISPUTED,
];

/**
 * What a job looks like to whoever is asking. The customer's identity and
 * street addresses are private until the accepted job is paid. Postcodes are
 * NOT private: an approved provider cannot quote a route without them.
 */
type Viewer = {
    includeSupplierStatement?: boolean;
    userId: string;
    role: UserRole;
    contractorProfileId?: string | null;
    /** TradeTeam's per-user quote permission, distinct from viewing or finishing accepted work. */
    quoteAllowedByActor?: boolean;
    businessOwnerUserId?: string | null;
};

const CUSTOMER_PUBLIC = { id: true, firstName: true } as const;
const CUSTOMER_PRIVATE = { id: true, firstName: true, lastName: true, email: true, phone: true } as const;
const CONTRACTOR_PUBLIC = {
    id: true, businessName: true, rating: true, totalReviews: true, serviceArea: true,
    user: { select: { firstName: true } },
} as const;
const CONTRACTOR_PRIVATE = {
    id: true, businessName: true, phone: true, rating: true, totalReviews: true, serviceArea: true,
    user: { select: { firstName: true, lastName: true, email: true, phone: true } },
} as const;

@Injectable()
export class ServicesService {
    private readonly logger = new Logger(ServicesService.name);
    private feeReconciliationCursor: string | null = null;
    private feeReconciliationRunning = false;

    constructor(
        private readonly prisma: PrismaService,
        private readonly notifications: NotificationsService,
        private readonly email: EmailService,
        private readonly payments: PaymentsService,
        private readonly config: ConfigService,
        @Optional() private readonly tradeTeam?: TradeTeamService,
        @Optional() private readonly jobAlerts?: ServiceJobAlertsService,
    ) { }

    // ── Money ──────────────────────────────────────────────────────────────

    /** TradeXchange paid jobs always use the agreed 9% CarMazium / 91% provider split. */
    private feeRate(): number {
        return 0.09;
    }

    /**
     * Split a gross amount. Fee rounds to the nearest penny; the contractor
     * gets the exact remainder so the two always sum to the gross.
     */
    private split(grossPence: number) {
        const rate = this.feeRate();
        return { rate, ...splitMarketplaceGross(grossPence) };
    }

    private frontendUrl(): string {
        return resolveFrontendUrl(this.config.get<string>('FRONTEND_URL'));
    }

    private async withActiveJobSlot<T>(
        customerId: string,
        work: (tx: any) => Promise<T>,
    ): Promise<T> {
        const run = async (tx: any) => {
            // Serialize creates per customer so simultaneous requests cannot
            // both observe a free slot and bypass the active-job limit.
            if (typeof tx.$executeRaw === 'function') {
                await tx.$executeRaw(Prisma.sql`
                    SELECT pg_advisory_xact_lock(hashtextextended(${`service-job:${customerId}`}, 0))
                `);
            }
            const activeCount = typeof tx.serviceJob.count === 'function'
                ? await tx.serviceJob.count({
                    where: {
                        customerId,
                        status: { in: ACTIVE_CUSTOMER_JOB_STATUSES },
                    },
                })
                : 0;
            if (activeCount >= MAX_ACTIVE_SERVICE_JOBS_PER_CUSTOMER) {
                throw new BadRequestException(
                    `You can have up to ${MAX_ACTIVE_SERVICE_JOBS_PER_CUSTOMER} active Delivery/Inspection jobs at one time. Finish or close an existing job before posting another.`,
                );
            }
            return work(tx);
        };

        if (typeof (this.prisma as any).$transaction === 'function') {
            return (this.prisma as any).$transaction(run);
        }
        return run(this.prisma as any);
    }

    private async currentNewWorkCapability(
        contractorProfileId: string,
        serviceType: ServiceType,
    ) {
        const capability = await this.prisma.contractorCapability.findUnique({
            where: {
                contractorId_serviceType: {
                    contractorId: contractorProfileId,
                    serviceType,
                },
                AND: [dealerServiceEligibilityWhere()],
            },
            select: {
                status: true,
                verificationStatus: true,
                verificationExpiresAt: true,
                jobNationwide: true,
                jobPostcodeAreas: true,
            },
        });
        return capabilityVerificationIsCurrent(capability) ? capability : null;
    }

    private async assertProviderPayoutReadyForNewWork(contractorProfileId: string) {
        const provider = await this.prisma.contractorProfile.findUnique({
            where: { id: contractorProfileId },
            select: {
                user: {
                    select: {
                        stripeConnectAccountId: true,
                    },
                },
            },
        });
        const accountId = provider?.user?.stripeConnectAccountId;
        if (!accountId) {
            throw new ForbiddenException(
                'Complete Stripe Connect payout setup before taking new TradeXchange paid work.',
            );
        }

        let readiness: { ready: boolean };
        try {
            readiness = await this.payments.refreshConnectAccountReadiness(accountId);
        } catch (error: any) {
            this.logger.warn(
                `Unable to refresh Stripe Connect readiness for provider ${contractorProfileId}: ${error?.message}`,
            );
            throw new ServiceUnavailableException(
                'CarMazium could not verify your payout account with Stripe. Please try again shortly.',
            );
        }
        if (!readiness.ready) {
            throw new ForbiddenException(
                'Your Stripe Connect account is not currently ready for payouts. Complete any outstanding Stripe requirements before taking new work.',
            );
        }
    }

    private async eligibleProviderCountForJob(
        serviceType: ServiceType,
        workPostcodeArea: string | null,
    ): Promise<number> {
        return this.prisma.contractorCapability.count({
            where: {
                serviceType,
                ...verifiedCapabilityWhere(new Date()),
                AND: [dealerServiceEligibilityWhere()],
                contractor: {
                    deletedAt: null,
                    user: {
                        stripeConnectAccountId: { not: null },
                        stripeConnectOnboardingComplete: true,
                    },
                },
                OR: [
                    { jobNationwide: true },
                    ...(workPostcodeArea ? [{ jobPostcodeAreas: { has: workPostcodeArea } }] : []),
                ],
            },
        });
    }

    private async capabilityAllowsJob(
        contractorProfileId: string,
        serviceType: ServiceType,
        workPostcodeArea: string | null,
    ): Promise<boolean> {
        const capability = await this.currentNewWorkCapability(contractorProfileId, serviceType);
        if (!capability) return false;

        // Compatibility for the older in-memory test harness only. Production
        // rows have these columns after Block 8, but missing coverage fields must
        // never bypass the verification gate above.
        if (
            (capability as any).jobNationwide === undefined
            && (capability as any).jobPostcodeAreas === undefined
        ) {
            return true;
        }

        if (capability.jobNationwide) return true;
        if (!workPostcodeArea) return false;
        return (capability.jobPostcodeAreas ?? [])
            .map((area) => area.toUpperCase())
            .includes(workPostcodeArea.toUpperCase());
    }

    private jobArea(job: {
        workPostcodeArea?: string | null;
        serviceType: ServiceType;
        pickupPostcode?: string | null;
        servicePostcode?: string | null;
    }): string | null {
        return job.workPostcodeArea
            ?? postcodeArea(
                job.serviceType === ServiceType.DELIVERY
                    ? job.pickupPostcode
                    : job.servicePostcode,
            );
    }

    private prepareManualJobVehicles(customerId: string, serviceType: ServiceType, vehicles: CreateJobDto['vehicles']) {
        return prepareServiceJobVehicles(this.prisma, customerId, serviceType, vehicles);
    }

    // ── Capabilities ───────────────────────────────────────────────────────

    /**
     * Apply to provide a service. Creates the ContractorProfile on first use —
     * nothing else in the codebase ever did, so this is where a CONTRACTOR
     * account becomes a real contractor.
     */
    async applyCapability(userId: string, dto: ApplyCapabilityDto) {
        if (dto.serviceType === ServiceType.WARRANTY) throw new BadRequestException("Warranty partners are managed by CarMazium admin. Contact our team directly.");
        if (dto.serviceType === ServiceType.FINANCE) throw new BadRequestException("Finance provider registration is closed. Contact CarMazium directly.");
        const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
        if (user?.role !== UserRole.CONTRACTOR) {
            throw new ForbiddenException('Switch your account to a service provider before applying.');
        }

        const profile = await this.prisma.contractorProfile.upsert({
            where: { userId },
            create: {
                userId,
                businessName: dto.businessName?.trim() || null,
                phone: dto.phone?.trim() || null,
                serviceArea: dto.serviceArea?.trim() || null,
            },
            update: {
                ...(dto.businessName !== undefined && { businessName: dto.businessName.trim() || null }),
                ...(dto.phone !== undefined && { phone: dto.phone.trim() || null }),
                ...(dto.serviceArea !== undefined && { serviceArea: dto.serviceArea.trim() || null }),
            },
        });

        const { capability, changed } = await applyExistingProfileCapability(this.prisma, profile.id, dto.serviceType, true);
        if (!changed) return capability;

        await this.notifyAdmins(
            'SERVICE_CAPABILITY_APPLIED',
            'New provider application',
            `${profile.businessName || 'A contractor'} applied to provide ${this.label(dto.serviceType)}.`,
            '/dashboard/admin/services',
        );

        return capability;
    }

    async myCapabilities(userId: string) {
        const profile = await this.prisma.contractorProfile.findUnique({
            where: { userId },
            include: { capabilities: { orderBy: { appliedAt: 'desc' } } },
        });
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { stripeConnectAccountId: true, stripeConnectOnboardingComplete: true },
        });
        return {
            profile: profile
                ? { id: profile.id, businessName: profile.businessName, phone: profile.phone, serviceArea: profile.serviceArea }
                : null,
            capabilities: profile?.capabilities ?? [],
            stripeConnect: {
                connected: !!user?.stripeConnectAccountId,
                complete: !!user?.stripeConnectOnboardingComplete,
            },
        };
    }

    async updateJobMatching(userId: string, capabilityId: string, dto: UpdateJobMatchingDto) {
        const capability = await this.prisma.contractorCapability.findFirst({
            where: {
                id: capabilityId,
                contractor: { userId, deletedAt: null },
            },
            select: { id: true, serviceType: true },
        });
        if (!capability) throw new NotFoundException('Service capability not found on your account.');
        if (!JOB_SERVICE_AREAS.includes(capability.serviceType)) {
            throw new BadRequestException('Job matching settings apply only to Delivery/Recovery and Inspection capabilities.');
        }

        const postcodeAreas = [...new Set((dto.jobPostcodeAreas ?? [])
            .map((area) => area.trim().toUpperCase())
            .filter(Boolean))];
        if (!dto.jobNationwide && postcodeAreas.length === 0) {
            throw new BadRequestException('Choose nationwide coverage or at least one UK postcode area.');
        }

        return this.prisma.contractorCapability.update({
            where: { id: capability.id },
            data: {
                jobNationwide: dto.jobNationwide,
                jobPostcodeAreas: dto.jobNationwide ? [] : postcodeAreas,
            },
        });
    }

    async updateLeadMatching(userId: string, capabilityId: string, dto: UpdateLeadMatchingDto) {
        throw new ForbiddenException('Finance and warranty providers and eligibility are managed by CarMazium admin.');
    }

    async adminListCapabilities(
        input?: CapabilityStatus | { status?: CapabilityStatus; serviceType?: ServiceType; q?: string },
    ) {
        const filters: { status?: CapabilityStatus; serviceType?: ServiceType; q?: string } =
            typeof input === 'string' ? { status: input as CapabilityStatus } : (input ?? {});
        const { status, serviceType } = filters;
        const q = filters.q?.trim().slice(0, 100) || undefined;

        if (status && !Object.values(CapabilityStatus).includes(status)) {
            throw new BadRequestException(`Unknown status "${status}"`);
        }
        if (serviceType && !Object.values(ServiceType).includes(serviceType)) {
            throw new BadRequestException(`Unknown service type "${serviceType}"`);
        }

        return this.prisma.contractorCapability.findMany({
            where: {
                ...(status ? { status } : {}),
                ...(serviceType ? { serviceType } : {}),
                ...(q ? {
                    contractor: {
                        is: {
                            OR: [
                                { businessName: { contains: q, mode: 'insensitive' } },
                                {
                                    user: {
                                        is: {
                                            OR: [
                                                { email: { contains: q, mode: 'insensitive' } },
                                                { firstName: { contains: q, mode: 'insensitive' } },
                                                { lastName: { contains: q, mode: 'insensitive' } },
                                            ],
                                        },
                                    },
                                },
                            ],
                        },
                    },
                } : {}),
            },
            orderBy: { appliedAt: 'asc' },
            take: 250,
            include: {
                contractor: {
                    select: {
                        id: true, businessName: true, phone: true, serviceArea: true,
                        user: {
                            select: {
                                id: true, firstName: true, lastName: true, email: true,
                                stripeConnectAccountId: true, stripeConnectOnboardingComplete: true,
                            },
                        },
                    },
                },
                reviewedBy: { select: { firstName: true, lastName: true } },
            },
        });
    }

    async adminReviewCapability(adminId: string, id: string, dto: ReviewCapabilityDto) {
        const cap = await this.prisma.contractorCapability.findUnique({
            where: { id },
            include: { contractor: { include: { user: { include: { dealerProfile: { include: { kyc: true } } } } } } },
        });
        if (!cap) throw new NotFoundException('Application not found');

        let verification: Awaited<ReturnType<typeof assertCapabilityVerificationReady>> | null = null;
        if (dto.status === CapabilityStatus.APPROVED) {
            if (
                JOB_SERVICE_AREAS.includes(cap.serviceType)
                && (cap as any).jobNationwide === false
                && Array.isArray((cap as any).jobPostcodeAreas)
                && (cap as any).jobPostcodeAreas.length === 0
            ) {
                throw new BadRequestException(
                    'Configure nationwide coverage or at least one UK postcode area before approving this paid-job capability.',
                );
            }
            const u = cap.contractor.user;
            assertDealerServiceReady(u, cap.serviceType);
            if (!u.stripeConnectAccountId) {
                throw new BadRequestException(
                    'This provider has not completed Stripe Connect onboarding. Approve once payouts are enabled.',
                );
            }
            try {
                const readiness = await this.payments.refreshConnectAccountReadiness(u.stripeConnectAccountId);
                if (!readiness.ready) {
                    throw new BadRequestException(
                        'This provider’s Stripe Connect account is not currently ready for payouts.',
                    );
                }
            } catch (error) {
                if (error instanceof BadRequestException) throw error;
                this.logger.warn(
                    `Unable to verify Stripe Connect before approving provider capability ${id}: ${(error as any)?.message}`,
                );
                throw new ServiceUnavailableException(
                    'CarMazium could not verify the provider payout account with Stripe. Please try again shortly.',
                );
            }
            verification = await assertCapabilityVerificationReady(this.prisma, id, cap.serviceType);
        }

        const now = new Date();
        const updated = await this.prisma.contractorCapability.update({
            // Stripe verification can yield while another administrator changes this application.
            // Atomically retain that newer decision, including edits that keep the same status.
            where: { id, status: cap.status, updatedAt: cap.updatedAt },
            data: {
                status: dto.status,
                reviewedAt: now,
                reviewedById: adminId,
                reviewNote: dto.reviewNote ?? null,
                ...(dto.status === CapabilityStatus.APPROVED && verification?.recommendedExpiresAt
                    ? {
                        verificationStatus: 'VERIFIED',
                        verificationCompletedAt: now,
                        verificationExpiresAt: verification.recommendedExpiresAt,
                        verificationReminder30SentAt: null,
                        verificationReminder7SentAt: null,
                    }
                    : dto.status === CapabilityStatus.REJECTED
                        ? { verificationStatus: 'REJECTED' }
                        : {}),
            },
        }).catch((error: unknown) => {
            if ((error as { code?: string })?.code === 'P2025') {
                throw new ConflictException('The service application changed during review. Reload and review the current application before deciding.');
            }
            throw error;
        });

        const u = cap.contractor.user;
        const label = this.label(cap.serviceType);
        if (dto.status === CapabilityStatus.APPROVED) {
            await this.notify(u.id, 'SERVICE_CAPABILITY_APPROVED', `Approved for ${label}`,
                `Your ${label} service has been approved. Review your service settings and availability.`, '/dashboard/partner');
            this.sendEmail(u.email, u.firstName, `You're approved for ${label}`,
                `Your application to provide <strong>${label}</strong> has been approved. Review your service settings and availability in My Services.`,
                'Manage services', '/dashboard/partner');
        } else {
            const verb = dto.status === CapabilityStatus.SUSPENDED ? 'suspended' : 'not approved';
            await this.notify(u.id, 'SERVICE_CAPABILITY_REJECTED', `${label} application ${verb}`,
                dto.reviewNote || `Your ${label} application was ${verb}.`, '/dashboard/service/capabilities');
            this.sendEmail(u.email, u.firstName, `Your ${label} application was ${verb}`,
                `${dto.reviewNote ? `<p>${escapeHtml(dto.reviewNote)}</p>` : ''}<p>You can update your details and apply again from your provider dashboard.</p>`,
                'View application', '/dashboard/service/capabilities');
        }

        return updated;
    }


    /**
     * Notify active administrators when a paid TradeXchange job is actually
     * created (manual, purchase delivery or post-auction inspection).
     * Provider coverage is based on the existing verified/Stripe-ready
     * matching rules, NOT a promise that someone is available at that time.
     * Notification failures must never roll back or prevent a valid job post.
     */
    private async notifyAdminsOfNewJob(job: {
        id: string;
        serviceType: ServiceType;
        title: string;
        workPostcodeArea?: string | null;
        pickupPostcode?: string | null;
        deliveryPostcode?: string | null;
        servicePostcode?: string | null;
    }): Promise<void> {
        try {
            let eligibleCount: number | null = null;
            try {
                eligibleCount = await this.eligibleProviderCountForJob(
                    job.serviceType, job.workPostcodeArea ?? null,
                );
            } catch (error: any) {
                this.logger.warn(`Cannot check eligible providers for TradeXchange job ${job.id}: ${error?.message}`);
            }

            const needsHelp = eligibleCount === 0;
            const location = job.serviceType === ServiceType.DELIVERY
                ? [job.pickupPostcode, job.deliveryPostcode].filter(Boolean).join(' → ')
                : job.servicePostcode || job.workPostcodeArea || 'Postcode not specified';
            const link = `/dashboard/admin/services/jobs/${job.id}`;
            const label = this.label(job.serviceType);
            const title = needsHelp
                ? `Provider assistance needed: ${label} job`
                : `New TradeXchange ${label} job`;
            const coverageMessage = needsHelp
                ? 'No currently verified, payout-ready provider matches the configured service/postcode coverage. Please help source a provider.'
                : eligibleCount === null
                    ? 'Provider coverage could not be checked automatically. Please review the job.'
                    : `${eligibleCount} verified provider${eligibleCount === 1 ? '' : 's'} currently match configured service/postcode coverage (availability not confirmed).`;

            await this.notifyAdmins(
                needsHelp ? 'SERVICE_JOB_NEEDS_PROVIDER' : 'SERVICE_JOB_POSTED',
                title,
                `"${job.title}" · ${location}. ${coverageMessage}`,
                link,
            );
        } catch (error: any) {
            this.logger.warn(`Admin notification failed for new TradeXchange job ${job.id}: ${error?.message}`);
        }
    }

    // ── Jobs: customer ─────────────────────────────────────────────────────

    async createJob(customerId: string, dto: CreateJobDto) {
        if (!(JOB_SERVICE_TYPES as readonly ServiceType[]).includes(dto.serviceType)) {
            throw new BadRequestException(`${this.label(dto.serviceType)} is enquiry-based and does not take jobs yet.`);
        }
        assertServiceAcceptingNewRequests(dto.serviceType);

        const requestedFor = parseFutureRequestedFor(dto.requestedFor);
        let pickupPostcode: string | null = null;
        let deliveryPostcode: string | null = null;
        let servicePostcode: string | null = null;

        if (dto.serviceType === ServiceType.DELIVERY) {
            pickupPostcode = requireUkPostcode(dto.pickupPostcode, 'Pickup postcode');
            deliveryPostcode = requireUkPostcode(dto.deliveryPostcode, 'Delivery postcode');
        } else {
            servicePostcode = requireUkPostcode(dto.servicePostcode, 'Inspection postcode');
        }

        const workPostcodeArea = postcodeArea(
            dto.serviceType === ServiceType.DELIVERY ? pickupPostcode : servicePostcode,
        );
        if (!workPostcodeArea) {
            throw new BadRequestException('Unable to determine the UK postcode area for this job.');
        }

        const vehicles = await this.prepareManualJobVehicles(customerId, dto.serviceType, dto.vehicles);

        const job = await this.withActiveJobSlot(customerId, async (tx) => tx.serviceJob.create({
            data: {
                customerId,
                serviceType: dto.serviceType,
                isRecovery: dto.serviceType === ServiceType.DELIVERY && !!dto.isRecovery,
                title: dto.title.trim(),
                description: dto.description?.trim() || null,
                pickupPostcode,
                pickupAddress: dto.pickupAddress?.trim() || null,
                deliveryPostcode,
                deliveryAddress: dto.deliveryAddress?.trim() || null,
                servicePostcode,
                serviceAddress: dto.serviceAddress?.trim() || null,
                workPostcodeArea,
                requestedFor,
                expiresAt: new Date(Date.now() + JOB_OPEN_DAYS * 86_400_000),
                vehicles: { create: vehicles },
            },
            include: { vehicles: true },
        }));

        this.logger.log(`Service job ${job.id} (${job.serviceType}) posted by ${customerId}`);
        await this.notifyAdminsOfNewJob(job);
        void this.jobAlerts?.forJob(job.id);
        return job;
    }

    async createJobFromPurchase(customerId: string, dto: JobFromPurchaseDto) {
        assertServiceAcceptingNewRequests(ServiceType.DELIVERY);

        const hasOffer = !!dto.offerId;
        const hasAuction = !!dto.auctionId;
        if (hasOffer === hasAuction) {
            throw new BadRequestException('Provide exactly one purchase source: offerId or auctionId.');
        }

        const purchaseCustomerId = hasAuction
            ? await resolveBusinessBuyerId(this.prisma, customerId)
            : customerId;
        // Legacy clients can resolve staff to an employer without a workspace header.
        // Account ownership alone does not assign the source vehicle to that business.
        if (purchaseCustomerId !== customerId)
            throw new ForbiddenException('Ask the business owner to arrange this purchase-linked service. The vehicle has no verified business assignment.');

        let listing: any = null;
        let vehicle: { registration?: string | null; make?: string | null; model?: string | null; year?: number | null } | null = null;
        const sourceWhere = dto.offerId
            ? { sourceOfferId: dto.offerId, serviceType: ServiceType.DELIVERY }
            : { sourceAuctionId: dto.auctionId!, serviceType: ServiceType.DELIVERY };

        if (dto.offerId) {
            const offer = await this.prisma.offer.findUnique({
                where: { id: dto.offerId },
                include: {
                    listing: {
                        include: {
                            vehicle: true,
                            sale: { select: { buyerId: true } },
                            seller: {
                                select: {
                                    postcode: true,
                                    location: true,
                                    dealerProfile: {
                                        select: {
                                            businessAddress: true,
                                            kyc: {
                                                select: {
                                                    tradingAddress: true,
                                                    businessRegisteredAddress: true,
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            });
            if (!offer) throw new NotFoundException('Offer not found');
            if (offer.buyerId !== purchaseCustomerId) throw new ForbiddenException('Not your purchase');
            if (offer.status !== 'ACCEPTED') {
                throw new BadRequestException('Only an accepted retail offer can create a delivery job.');
            }
            if (offer.listing.deletedAt || !['OFFER_ACCEPTED', 'SOLD'].includes(String(offer.listing.status))) {
                throw new BadRequestException('This retail purchase is not in a delivery-eligible state.');
            }
            if (offer.listing.sale && offer.listing.sale.buyerId !== purchaseCustomerId) {
                throw new ForbiddenException('This vehicle was sold to a different buyer.');
            }

            listing = offer.listing;
            vehicle = {
                registration: offer.listing.vehicle?.vrm ?? offer.listing.vrm ?? null,
                make: offer.listing.vehicle?.make ?? offer.listing.make ?? null,
                model: offer.listing.vehicle?.model ?? offer.listing.model ?? null,
                year: offer.listing.vehicle?.year ?? offer.listing.year ?? null,
            };
        } else {
            const auction = await this.prisma.auction.findUnique({
                where: { id: dto.auctionId! },
                include: {
                    listing: {
                        include: {
                            vehicle: true,
                            sale: { select: { buyerId: true } },
                            seller: {
                                select: {
                                    postcode: true,
                                    location: true,
                                    dealerProfile: {
                                        select: {
                                            businessAddress: true,
                                            kyc: {
                                                select: {
                                                    tradingAddress: true,
                                                    businessRegisteredAddress: true,
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            });
            if (!auction) throw new NotFoundException('Auction not found');
            if (auction.winnerId !== purchaseCustomerId) throw new ForbiddenException('Not your purchase');
            if (auction.status !== 'ENDED' || auction.listing.status !== 'SOLD' || auction.listing.deletedAt) {
                throw new BadRequestException('This auction purchase is not in a completed sale state.');
            }
            if (!auction.buyerFeePaid) {
                throw new BadRequestException('Pay the auction buyer fee before arranging TradeXchange delivery.');
            }
            if (!auction.listing.sale || auction.listing.sale.buyerId !== purchaseCustomerId) {
                throw new ForbiddenException('The auction sale record does not belong to this buyer.');
            }

            listing = auction.listing;
            vehicle = {
                registration: auction.listing.vehicle?.vrm ?? auction.listing.vrm ?? null,
                make: auction.listing.vehicle?.make ?? auction.listing.make ?? null,
                model: auction.listing.vehicle?.model ?? auction.listing.model ?? null,
                year: auction.listing.vehicle?.year ?? auction.listing.year ?? null,
            };
        }

        let sellerPostcode: string;
        try {
            sellerPostcode = requireUkPostcode(listing?.seller?.postcode, 'Seller postcode');
        } catch {
            throw new BadRequestException(
                'The seller has no valid UK postcode on file — post a delivery job manually with the pickup address.',
            );
        }
        const deliveryPostcode = requireUkPostcode(dto.deliveryPostcode, 'Delivery postcode');
        const requestedFor = parseFutureRequestedFor(dto.requestedFor);
        const workPostcodeArea = postcodeArea(sellerPostcode);
        if (!workPostcodeArea) {
            throw new BadRequestException('Unable to determine the seller postcode area for delivery matching.');
        }

        const pickupAddress = [
            listing?.seller?.dealerProfile?.kyc?.tradingAddress,
            listing?.seller?.dealerProfile?.businessAddress,
            listing?.seller?.dealerProfile?.kyc?.businessRegisteredAddress,
            listing?.seller?.location,
            listing?.location,
        ].map((value: unknown) => typeof value === 'string' ? value.trim() : '')
            .find((value: string) => value.length > 0) || null;

        const existing = await this.prisma.serviceJob.findFirst({
            where: {
                customerId: purchaseCustomerId,
                ...sourceWhere,
                status: { notIn: [ServiceJobStatus.CANCELLED, ServiceJobStatus.EXPIRED] },
            },
            include: { vehicles: true },
        });
        if (existing) return existing;

        try {
            const job = await this.withActiveJobSlot(purchaseCustomerId, async (tx) => tx.serviceJob.create({
                data: {
                    customerId: purchaseCustomerId,
                    serviceType: ServiceType.DELIVERY,
                    title: `Deliver ${listing.title}`.slice(0, 120),
                    pickupPostcode: sellerPostcode,
                    pickupAddress,
                    deliveryPostcode,
                    deliveryAddress: dto.deliveryAddress?.trim() || null,
                    workPostcodeArea,
                    requestedFor,
                    expiresAt: new Date(Date.now() + JOB_OPEN_DAYS * 86_400_000),
                    sourceOfferId: dto.offerId ?? null,
                    sourceAuctionId: dto.auctionId ?? null,
                    vehicles: {
                        create: [{
                            registration: vehicle?.registration?.toUpperCase().replace(/\s+/g, '') || null,
                            make: vehicle?.make?.trim() || null,
                            model: vehicle?.model?.trim() || null,
                            year: vehicle?.year ?? null,
                            listingId: listing.id,
                        }],
                    },
                },
                include: { vehicles: true },
            }));
            await this.notifyAdminsOfNewJob(job);
        void this.jobAlerts?.forJob(job.id);
            return job;
        } catch (error) {
            // The database has partial unique indexes for active purchase-linked
            // delivery jobs. If two clicks arrive concurrently, the losing
            // request returns the already-created job instead of creating a
            // duplicate workflow.
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                const raced = await this.prisma.serviceJob.findFirst({
                    where: {
                        customerId: purchaseCustomerId,
                        ...sourceWhere,
                        status: { notIn: [ServiceJobStatus.CANCELLED, ServiceJobStatus.EXPIRED] },
                    },
                    include: { vehicles: true },
                });
                if (raced) return raced;
            }
            throw error;
        }
    }

    /**
     * Create an inspection tied to a won auction so any later refusal can be
     * proven against a real CarMazium inspection job, not free-text buyer input.
     */
    async createInspectionFromAuction(customerId: string, dto: InspectionFromAuctionDto) {
        assertServiceAcceptingNewRequests(ServiceType.INSPECTION);
        const purchaseCustomerId = await resolveBusinessBuyerId(this.prisma, customerId);
        if (purchaseCustomerId !== customerId)
            throw new ForbiddenException('Ask the business owner to arrange this purchase-linked service. The vehicle has no verified business assignment.');

        const auction = await this.prisma.auction.findUnique({
            where: { id: dto.auctionId },
            include: {
                listing: {
                    include: {
                        vehicle: true,
                        sale: { select: { buyerId: true } },
                        seller: {
                            select: {
                                postcode: true,
                                location: true,
                                dealerProfile: {
                                    select: {
                                        businessAddress: true,
                                        kyc: {
                                            select: {
                                                tradingAddress: true,
                                                businessRegisteredAddress: true,
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        });
        if (!auction) throw new NotFoundException('Auction not found');
        if (auction.winnerId !== customerId) throw new ForbiddenException('Not your auction purchase');
        if (
            auction.status !== 'ENDED'
            || auction.listing.status !== 'SOLD'
            || auction.listing.deletedAt
        ) {
            throw new BadRequestException('This auction purchase is not in an inspection-eligible state.');
        }
        if (!auction.buyerFeePaid) {
            throw new BadRequestException('Pay the auction buyer fee before arranging an inspection.');
        }
        if (!auction.listing.sale || auction.listing.sale.buyerId !== customerId) {
            throw new ForbiddenException('The auction sale record does not belong to this buyer.');
        }
        if (auction.sellerBonusReleased) {
            throw new BadRequestException('The handover has already been approved and can no longer be inspected for refusal.');
        }

        const existing = await this.prisma.serviceJob.findFirst({
            where: {
                customerId,
                serviceType: ServiceType.INSPECTION,
                sourceAuctionId: auction.id,
                status: { notIn: [ServiceJobStatus.CANCELLED, ServiceJobStatus.EXPIRED] },
            },
            include: { vehicles: true },
        });
        if (existing) return existing;

        const servicePostcode = requireUkPostcode(
            dto.servicePostcode || auction.listing.seller?.postcode,
            'Inspection postcode',
        );
        const workPostcodeArea = postcodeArea(servicePostcode);
        if (!workPostcodeArea) {
            throw new BadRequestException('Unable to determine the inspection postcode area.');
        }

        const serviceAddress = dto.serviceAddress?.trim() || [
            auction.listing.seller?.dealerProfile?.kyc?.tradingAddress,
            auction.listing.seller?.dealerProfile?.businessAddress,
            auction.listing.seller?.dealerProfile?.kyc?.businessRegisteredAddress,
            auction.listing.seller?.location,
            auction.listing.location,
        ].map((value: unknown) => typeof value === 'string' ? value.trim() : '')
            .find((value: string) => value.length > 0) || null;

        const requestedFor = parseFutureRequestedFor(dto.requestedFor);
        const vehicle = {
            registration: auction.listing.vehicle?.vrm ?? auction.listing.vrm ?? null,
            make: auction.listing.vehicle?.make ?? auction.listing.make ?? null,
            model: auction.listing.vehicle?.model ?? auction.listing.model ?? null,
            year: auction.listing.vehicle?.year ?? auction.listing.year ?? null,
        };

        const job = await this.withActiveJobSlot(customerId, async (tx) => tx.serviceJob.create({
            data: {
                customerId,
                serviceType: ServiceType.INSPECTION,
                title: `Inspect ${auction.listing.title}`.slice(0, 120),
                description: 'Post-auction pre-handover inspection.',
                servicePostcode,
                serviceAddress,
                workPostcodeArea,
                requestedFor,
                expiresAt: new Date(Date.now() + JOB_OPEN_DAYS * 86_400_000),
                sourceAuctionId: auction.id,
                vehicles: {
                    create: [{
                        registration: vehicle.registration?.toUpperCase().replace(/\s+/g, '') || null,
                        make: vehicle.make?.trim() || null,
                        model: vehicle.model?.trim() || null,
                        year: vehicle.year ?? null,
                        listingId: auction.listing.id,
                    }],
                },
            },
            include: { vehicles: true },
        }));
        await this.notifyAdminsOfNewJob(job);
        void this.jobAlerts?.forJob(job.id);
        return job;
    }

    private async directBookingMetadata<T extends { id: string; status: string; acceptedAt?: Date | null }>(jobs: T[]) {
        if (!jobs.length) return jobs;
        const bookings = await this.prisma.marketplaceBooking.findMany({
            where: { jobId: { in: jobs.map(job => job.id) } },
            select: { jobId: true, mode: true, events: { orderBy: { sequence: 'desc' }, take: 1, select: { action: true } } },
        });
        const byId = new Map(bookings.map(b => [b.jobId, b]));
        return jobs.map(job => {
            const booking = byId.get(job.id);
            return { ...job, directBooking: !!booking,
                directBookingStatus: booking ? marketplacePendingBookingStatus(job, booking) : undefined };
        });
    }

    async myJobsPage(
        userId: string,
        options: { limit?: number; cursor?: string } = {},
    ) {
        const permissions = this.customerPermissions();
        const actor = await permissions.runtime(userId, 'BOOK');
        const { customerId } = actor;
        const limit = boundedServiceLimit(options.limit);
        const cursor = decodeServiceCursor(options.cursor);
        const cursorDate = cursor ? new Date(cursor.at) : null;
        const jobs = await this.prisma.serviceJob.findMany({
            where: {
                ...permissions.jobsWhere(actor),
                ...(cursorDate ? {
                    OR: [
                        { createdAt: { lt: cursorDate } },
                        { createdAt: cursorDate, id: { lt: cursor!.id } },
                    ],
                } : {}),
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
            include: {
                vehicles: true,
                contractor: { select: CONTRACTOR_PUBLIC },
                _count: { select: { quotes: { where: { status: ServiceQuoteStatus.ACTIVE } } } },
            },
        });
        const page = makeServicePage(await this.directBookingMetadata(jobs), limit, (job) => ({
            at: job.createdAt.toISOString(),
            id: job.id,
        }));
        await permissions.runtime(userId, 'BOOK', undefined, customerId);
        return page;
    }

    /** Compatibility helper for internal/tests; HTTP routes use cursor pages. */
    async myJobs(customerId: string) {
        return (await this.myJobsPage(customerId, { limit: 50 })).items;
    }

    async cancelJob(userId: string, jobId: string, dto: CancelJobDto) {
        const permissions = this.customerPermissions();
        const { customerId } = await permissions.job(userId, 'BOOK', jobId);
        const job = await this.ownJob(customerId, jobId);
        if (job.status !== ServiceJobStatus.OPEN) {
            throw new BadRequestException(
                job.status === ServiceJobStatus.ACCEPTED
                    ? 'A quote has been accepted and checkout is pending. Complete payment or let the unpaid acceptance reopen; paid jobs can be disputed.'
                    : 'This job can no longer be cancelled.',
            );
        }

        const quotes = await this.prisma.serviceQuote.findMany({
            where: { jobId, status: ServiceQuoteStatus.ACTIVE },
            include: { contractor: { include: { user: { select: { id: true } } } } },
        });

        await this.prisma.$transaction(async (tx) => {
            const actor = await permissions.job(userId, 'BOOK', jobId, tx, customerId);
            const cancelled = await tx.serviceJob.updateMany({
                where: { id: jobId, customerId, status: ServiceJobStatus.OPEN },
                data: { status: ServiceJobStatus.CANCELLED, cancelledAt: new Date(), cancelReason: dto.reason?.trim() || null },
            });
            if (cancelled.count !== 1) {
                throw new ConflictException('The job state changed before it could be cancelled.');
            }
            await tx.serviceQuote.updateMany({
                where: { jobId, status: ServiceQuoteStatus.ACTIVE },
                data: { status: ServiceQuoteStatus.EXPIRED },
            });
            await permissions.audit(tx, actor, 'CUSTOMER_JOB_CANCELLED', jobId);
        });

        for (const q of quotes) {
            await this.notify(q.contractor.user.id, 'SERVICE_JOB_CANCELLED', 'Job cancelled',
                `"${job.title}" was cancelled by the customer.`, `/dashboard/service/jobs`);
        }
        return { success: true };
    }

    async acceptQuote(customerId: string, jobId: string, quoteId: string): Promise<{ checkoutUrl: string }> {
        const job = await this.ownJob(customerId, jobId, { quotes: true, payment: true, vehicles: true });

        if (job.status === ServiceJobStatus.ACCEPTED && job.acceptedQuoteId === quoteId && job.payment) {
            const url = await this.freshCheckout(job.id, job.payment.id, job.payment.grossPence, job.title, customerId);
            return { checkoutUrl: url };
        }
        if (job.status !== ServiceJobStatus.OPEN) {
            throw new BadRequestException('This job is no longer open for acceptance.');
        }

        const now = new Date();
        if (job.expiresAt <= now) {
            throw new BadRequestException('This job has expired and can no longer accept a quote.');
        }

        const quote = job.quotes.find((q) => q.id === quoteId);
        if (!quote || quote.status !== ServiceQuoteStatus.ACTIVE) {
            throw new BadRequestException('That quote is no longer available.');
        }
        if (quote.validUntil && quote.validUntil <= now) {
            throw new BadRequestException('That quote has expired. Ask the provider to re-quote.');
        }
        // Recheck service approval AND current postcode matching at acceptance.
        // A provider may have changed their service area since first quoting.
        if (!(await this.capabilityAllowsJob(quote.contractorId, job.serviceType, this.jobArea(job)))) {
            throw new BadRequestException(
                'That provider is no longer verified or eligible for this job area. Choose another active quote.',
            );
        }
        await this.assertProviderPayoutReadyForNewWork(quote.contractorId);

        const { rate, platformFeePence, contractorPence } = this.split(quote.amountPence);

        const payment = await this.prisma.$transaction(async (tx) => {
            // Existing reservations survive pausing new marketplace creation.
            await lockLegacyServiceCapacity(tx, quote.contractorId, job.serviceType, job.requestedFor);
            const claimedJob = await tx.serviceJob.updateMany({
                where: {
                    id: jobId,
                    customerId,
                    status: ServiceJobStatus.OPEN,
                    expiresAt: { gt: now },
                },
                data: {
                    status: ServiceJobStatus.ACCEPTED,
                    acceptedQuoteId: quote.id,
                    contractorId: quote.contractorId,
                    agreedAmountPence: quote.amountPence,
                    platformFeeRate: new Prisma.Decimal(rate),
                    platformFeePence,
                    contractorAmountPence: contractorPence,
                    acceptedAt: now,
                },
            });
            if (claimedJob.count !== 1) {
                throw new ConflictException('The job state changed before the quote could be accepted.');
            }

            const claimedQuote = await tx.serviceQuote.updateMany({
                where: {
                    id: quote.id,
                    amountPence: quote.amountPence,
                    updatedAt: quote.updatedAt,
                    jobId,
                    contractorId: quote.contractorId,
                    status: ServiceQuoteStatus.ACTIVE,
                    OR: [{ validUntil: null }, { validUntil: { gt: now } }],
                },
                data: { status: ServiceQuoteStatus.ACCEPTED },
            });
            if (claimedQuote.count !== 1) {
                throw new ConflictException('The selected quote changed before it could be accepted.');
            }

            const createdPayment = await tx.servicePayment.create({
                data: {
                    jobId,
                    customerId,
                    contractorId: quote.contractorId,
                    grossPence: quote.amountPence,
                    platformFeeRate: new Prisma.Decimal(rate),
                    platformFeePence,
                    contractorPence,
                },
            });

            await tx.serviceQuote.updateMany({
                where: { jobId, status: ServiceQuoteStatus.ACTIVE, id: { not: quote.id } },
                data: { status: ServiceQuoteStatus.DECLINED },
            });
            return createdPayment;
        });

        const declined = job.quotes.filter((q) => q.id !== quote.id && q.status === ServiceQuoteStatus.ACTIVE);
        for (const q of declined) {
            const c = await this.prisma.contractorProfile.findUnique({ where: { id: q.contractorId }, select: { userId: true } });
            if (c) await this.notify(c.userId, 'SERVICE_QUOTE_DECLINED', 'Quote not chosen',
                `The customer went with another provider for "${job.title}".`, '/dashboard/service/jobs');
        }

        const url = await this.freshCheckout(jobId, payment.id, quote.amountPence, job.title, customerId);
        return { checkoutUrl: url };
    }

    /**
     * Return the existing payable Checkout session whenever possible. This
     * prevents repeated clicks or checkout re-entry from leaving multiple live
     * Stripe sessions that could each be paid for the same TradeXchange job.
     * A replacement session is created only after Stripe positively confirms
     * that the previous one is expired. If Stripe cannot verify it, fail closed.
     */

    /** Internal entry for the authorised, confirmed sandbox marketplace booking.
     * Reuses the existing Checkout/receipt/webhook implementation and payment row. */
    async startDirectBookingCheckout(userId: string, jobId: string) {
        const permissions = new ServiceCustomerPermissionsService(this.prisma, this.config);
        const { customerId } = await permissions.job(userId, 'PAY', jobId);
        const authorize = async () => { await this.prisma.$transaction(tx => permissions.job(userId, 'PAY', jobId, tx, customerId)); };
        if (this.config.get('TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED') !== 'true'
            || this.config.get('TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED') !== 'true'
            || this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') !== 'true' || !this.payments.isStripeInTestMode())
            throw new NotFoundException('Sandbox checkout is not available.');
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: { payment: {include:{feePolicy:{select:{paymentId:true}}}}, marketplaceBooking: {include:{hold:{include:{quotation:true}}}} } });
        if (!job?.marketplaceBooking || job.customerId !== customerId) throw new NotFoundException('Booking not found.');
        const p = job.payment;
        if (job.status !== ServiceJobStatus.ACCEPTED || !job.acceptedAt || job.expiresAt <= new Date() ||
            !p || p.status !== ServicePaymentStatus.PENDING || p.customerId !== customerId || p.contractorId !== job.contractorId ||
            p.grossPence !== job.agreedAmountPence || p.platformFeePence !== job.platformFeePence || p.contractorPence !== job.contractorAmountPence)
            throw new ConflictException('This booking is no longer ready for checkout.');
        if (hasCustomerCharge(job.marketplaceBooking.hold?.quotation?.details)) {
            if (!customerCheckoutTest(this.config) || !this.payments.isStripeInTestMode())
                throw new ConflictException('Customer service charge checkout is disabled.');
            await assertSandboxDatabase(this.prisma,this.config);
            if ((await (await this.payments.getStripeClient()).balance.retrieve()).livemode!==false)
                throw new ConflictException('Live marketplace checkout is not enabled.');
            const price=await customerCheckoutPrice(this.prisma,p.id);
            return this.freshCheckout(jobId,p.id,p.grossPence,job.title,customerId,job.expiresAt,authorize,true,
                customerChargeCheckoutItems(price));
        }
        const marked = !!p.feePolicy || hasQuotationProviderFeePolicy(job.marketplaceBooking.hold?.quotation?.details);
        if (marked) {
            await assertSandboxPayment(this.prisma,this.config,p.id);
            if ((await (await this.payments.getStripeClient()).balance.retrieve()).livemode !== false)
                throw new ConflictException('Live marketplace checkout is not enabled.');
        }
        return this.freshCheckout(jobId, p.id, p.grossPence, job.title, customerId, job.expiresAt, authorize, marked);
    }

    /** Internal reconciliation for an existing direct booking; never creates a Stripe session. */
    async recoverDirectBookingCheckoutSession(jobId: string): Promise<string | null> {
        const payment = await this.prisma.servicePayment.findUnique({
            where: { jobId }, include: { job: { include: { marketplaceBooking: true } } },
        });
        if (!payment?.job.marketplaceBooking) throw new NotFoundException('Booking payment not found.');
        if (payment.stripeCheckoutSessionId) return payment.stripeCheckoutSessionId;
        if (!this.payments.isStripeInTestMode()) throw new ConflictException('Sandbox checkout recovery is not available.');
        if (payment.status !== ServicePaymentStatus.PENDING || payment.job.status !== ServiceJobStatus.ACCEPTED ||
            payment.customerId !== payment.job.customerId || payment.contractorId !== payment.job.contractorId ||
            payment.grossPence !== payment.job.agreedAmountPence || payment.platformFeePence !== payment.job.platformFeePence ||
            payment.contractorPence !== payment.job.contractorAmountPence) {
            throw new ConflictException('Payment state requires reconciliation.');
        }
        const session = await findUnboundSandboxCheckout(await this.payments.getStripeClient(), payment);
        if (!session) return null;
        const saved = await this.prisma.servicePayment.updateMany({
            where: { id: payment.id, status: ServicePaymentStatus.PENDING, stripeCheckoutSessionId: null,
                job: { is: { status: ServiceJobStatus.ACCEPTED } } },
            data: { stripeCheckoutSessionId: session.id },
        });
        if (!saved.count) {
            const current = await this.prisma.servicePayment.findUnique({ where: { id: payment.id } });
            if (current?.stripeCheckoutSessionId !== session.id ||
                ![ServicePaymentStatus.PENDING, ServicePaymentStatus.PAID, ServicePaymentStatus.RELEASED].includes(current.status as any)) {
                throw new ConflictException('Payment state changed during checkout recovery.');
            }
        }
        return session.id;
    }

    private async assertDirectPurchasePayable(jobId: string) {
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId } });
        if (!job) throw new NotFoundException('Booking not found.');
        await assertMarketplaceJobPurchase(this.prisma, job);
    }

    private async freshCheckout(jobId: string, paymentId: string, grossPence: number, title: string, userId: string, checkoutDeadline?: Date, authorize?: () => Promise<void>, cardOnly = false, customerItems?: ReturnType<typeof customerChargeCheckoutItems>) {
        const stripe = await this.payments.getStripeClient();
        const base = this.frontendUrl();
        const payment = await this.prisma.servicePayment.findUnique({
            where: { id: paymentId },
            select: { stripeCheckoutSessionId: true },
        });
        const existingSessionId = payment?.stripeCheckoutSessionId ?? null;

        if (existingSessionId) {
            if (typeof stripe.checkout.sessions.retrieve !== 'function') {
                throw new BadRequestException('Unable to verify the existing checkout session. Please try again shortly.');
            }

            let existing: any;
            try {
                existing = await stripe.checkout.sessions.retrieve(existingSessionId);
            } catch (e: any) {
                this.logger.warn(`Could not verify Stripe Checkout session ${existingSessionId} for service job ${jobId}: ${e?.message}`);
                throw new BadRequestException('Unable to verify the existing checkout session. Please try again shortly.');
            }

            if (checkoutDeadline) assertServiceCheckoutBinding(existing, { id: paymentId, jobId, grossPence, stripeCheckoutSessionId: existingSessionId, job: { customerId: userId } }, true);
            if (existing.status === 'open') {
                if (checkoutDeadline) await this.assertDirectPurchasePayable(jobId);
                await authorize?.();
                if (existing.url) return existing.url;
                throw new BadRequestException('The existing checkout session is still open but Stripe returned no checkout URL.');
            }

            if (existing.status === 'complete') {
                if (existing.payment_status === 'paid') {
                    await this.payments.validateServiceCheckoutReceipt(existing, jobId, paymentId);
                    await this.markPaid(
                        jobId,
                        paymentId,
                        typeof existing.payment_intent === 'string' ? existing.payment_intent : null,
                    );
                    if (checkoutDeadline) {
                        const settled = await this.prisma.servicePayment.findUnique({ where: { id: paymentId } });
                        if (settled?.jobId !== jobId || settled.stripeCheckoutSessionId !== existingSessionId ||
                            ![ServicePaymentStatus.PAID, ServicePaymentStatus.RELEASED].includes(settled.status as any)) {
                            throw new ConflictException('Received funds require reconciliation. Refresh the booking; do not pay again.');
                        }
                    }
                    return `${base}/services/jobs/${jobId}?paid=1`;
                }
                throw new BadRequestException('The existing checkout session completed without a confirmed payment. Please contact support.');
            }

            if (existing.status !== 'expired') {
                this.logger.warn(`Unexpected Stripe Checkout status "${existing.status}" for service job ${jobId}; refusing replacement session.`);
                throw new BadRequestException('Unable to confirm that the previous checkout is closed. Please try again shortly.');
            }
        }

        if (checkoutDeadline && checkoutDeadline.getTime() - Date.now() < 30 * 60000)
            throw new ConflictException('The booking deadline is too close for a new checkout. Existing payment attempts require reconciliation.');
        if (checkoutDeadline) await this.assertDirectPurchasePayable(jobId);
        await authorize?.();
        const session = await stripe.checkout.sessions.create({
            ...(checkoutDeadline ? { expires_at: Math.floor(checkoutDeadline.getTime() / 1000), adaptive_pricing: { enabled: false } } : {}),
            ...(cardOnly ? { payment_method_types: ['card' as const] } : {}),
            mode: 'payment',
            line_items: customerItems ?? [{
                price_data: {
                    currency: 'gbp',
                    product_data: { name: title, description: checkoutDeadline ? 'Sandbox automotive service booking. Test payment only.' : 'TradeXchange service — held by CarMazium until the job is confirmed complete.' },
                    unit_amount: grossPence,
                },
                quantity: 1,
            }],
            metadata: { type: 'SERVICE_JOB', jobId, paymentId, userId },
            success_url: `${base}/services/jobs/${jobId}?paid=1`,
            cancel_url: `${base}/services/jobs/${jobId}?paid=0`,
        }, {
            idempotencyKey: `service-job-checkout-${paymentId}-${existingSessionId ?? 'initial'}`,
        });

        if (checkoutDeadline) {
            assertServiceCheckoutBinding(session, { id: paymentId, jobId, grossPence, stripeCheckoutSessionId: session.id, job: { customerId: userId } }, true);
            const saved = await this.prisma.servicePayment.updateMany({
                where: { id: paymentId, status: ServicePaymentStatus.PENDING, stripeCheckoutSessionId: existingSessionId,
                    job: { is: { status: ServiceJobStatus.ACCEPTED } } },
                data: { stripeCheckoutSessionId: session.id },
            });
            if (!saved.count) {
                const current = await this.prisma.servicePayment.findUnique({ where: { id: paymentId } });
                if (current?.stripeCheckoutSessionId !== session.id ||
                    ![ServicePaymentStatus.PENDING, ServicePaymentStatus.PAID, ServicePaymentStatus.RELEASED].includes(current.status as any))
                    throw new ConflictException('Payment state changed. Refresh the booking.');
                if (current.status !== ServicePaymentStatus.PENDING) return `${base}/services/jobs/${jobId}?paid=1`;
            }
        } else {
            await this.prisma.servicePayment.update({
                where: { id: paymentId },
                data: { stripeCheckoutSessionId: session.id, status: ServicePaymentStatus.PENDING },
            });
        }

        if (checkoutDeadline) await this.assertDirectPurchasePayable(jobId);
        await authorize?.();
        if (!session.url) throw new BadRequestException('Stripe did not return a checkout URL');
        return session.url;
    }

    async markPaid(jobId: string, paymentId: string, paymentIntentId: string | null) {
        const payment = await this.prisma.servicePayment.findUnique({ where: { id: paymentId }, include: { job: true, feePolicy: { select: { paymentId: true, allocationVersion:true } } } });
        if (!payment || payment.jobId !== jobId) {
            this.logger.error(`markPaid: payment ${paymentId} does not belong to job ${jobId}`);
            return;
        }
        if (payment.status === ServicePaymentStatus.PAID || payment.status === ServicePaymentStatus.RELEASED) {
            if (payment.feePolicy) await this.captureProviderProcessingFee(payment.id);
            return;
        }
        if (payment.status !== ServicePaymentStatus.PENDING || payment.job.status !== ServiceJobStatus.ACCEPTED) {
            this.logger.warn(
                `markPaid: refusing transition for payment ${paymentId} (${payment.status}) / job ${jobId} (${payment.job.status})`,
            );
            return;
        }

        const transitioned = await this.prisma.$transaction(async (tx) => {
            const locked = await tx.serviceJob.updateMany({ where: { id: jobId, status: ServiceJobStatus.ACCEPTED }, data: { updatedAt: new Date() } });
            if (locked.count !== 1) return false;
            const paid = await tx.servicePayment.updateMany({
                where: {
                    id: paymentId,
                    jobId,
                    status: ServicePaymentStatus.PENDING,
                    job: { is: { status: ServiceJobStatus.ACCEPTED } },
                },
                data: { status: ServicePaymentStatus.PAID, stripePaymentIntentId: paymentIntentId, paidAt: new Date() },
            });
            if (paid.count !== 1) return false;

            const jobPaid = await tx.serviceJob.updateMany({
                where: { id: jobId, status: ServiceJobStatus.ACCEPTED },
                data: {
                    status: ServiceJobStatus.PAID,
                    startedAt: null,
                    completedAt: null,
                    confirmedAt: null,
                },
            });
            if (jobPaid.count !== 1) {
                throw new ConflictException('The service job state changed while payment was being recorded.');
            }
            return true;
        });
        if (!transitioned) return;

        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            include: { contractor: { include: { user: true } }, customer: true },
        });
        if (!job?.contractor) return;

        const c = job.contractor.user;
        await this.notify(c.id, 'SERVICE_JOB_PAID', 'Service booking paid',
            `"${job.title}" is paid and ready. Contact details are now unlocked.`, `/dashboard/service/jobs/${jobId}`);
        await this.tradeTeam?.notifyOperationalStaff(
            job.contractor.id,
            job.serviceType,
            'SERVICE_JOB_PAID_TEAM',
            'Business job ready',
            `"${job.title}" is paid and ready for your authorised team.`,
            `/dashboard/service/jobs/${jobId}`,
        );
        this.sendEmail(c.email, c.firstName, `Booking paid: ${job.title}`,
            `<p>The customer has paid the agreed service price of <strong>${gbp(payment.grossPence)}</strong>. ${payment.feePolicy?.allocationVersion === 'CUSTOMER_SERVICE_3_V1' ? 'The total includes the customer service charge. Ordinary processing is not deducted again from your supplier share.' : payment.feePolicy ? 'Your provider amount is subject to the accepted commission and processing fees; the final net amount requires verified payment evidence.' : 'You will receive <strong>' + gbp(payment.contractorPence) + '</strong> once the job is confirmed complete.'}</p><p>Their contact details are now visible on the job.</p>`,
            'Open the job', `/dashboard/service/jobs/${jobId}`);

        await this.notify(job.customerId, 'SERVICE_JOB_PAID', 'Payment received',
            `Your provider for "${job.title}" has been notified. Their contact details are on the job.`, `/services/jobs/${jobId}`);
        this.sendEmail(job.customer.email, job.customer.firstName, `Payment received for ${job.title}`,
            `<p>We've received <strong>${gbp(payment.grossPence)}</strong>. It stays with CarMazium until you confirm the job is done.</p><p>Your provider${job.contractor.businessName ? `, <strong>${escapeHtml(job.contractor.businessName)}</strong>,` : ''} has been notified.</p>`,
            'View the job', `/services/jobs/${jobId}`);
        if (payment.feePolicy) await this.captureProviderProcessingFee(payment.id);
    }

    issueCompletionCode(userId: string, jobId: string) {
        return issueCompletionCode(this.prisma, userId, jobId, this.customerPermissions());
    }

    async confirmCompletion(userId: string, jobId: string) {
        const { customerId } = await this.customerPermissions().job(userId, 'PAY', jobId);
        const job = await this.ownJob(customerId, jobId);
        if (
            job.status !== ServiceJobStatus.COMPLETED ||
            !job.startedAt ||
            !job.completedAt ||
            job.completedAt < job.startedAt
        ) {
            throw new BadRequestException('The provider has not completed the required job lifecycle yet.');
        }
        return this.release(jobId, 'customer confirmed', false, { userId, customerId });
    }

    async openDispute(userId: string, jobId: string, reason?: string) {
        const permissions = this.customerPermissions();
        const { customerId } = await permissions.job(userId, 'BOOK', jobId);
        const job = await this.ownJob(customerId, jobId);
        const disputable: ServiceJobStatus[] = [ServiceJobStatus.PAID, ServiceJobStatus.IN_PROGRESS, ServiceJobStatus.COMPLETED, ServiceJobStatus.RELEASED];
        if (!disputable.includes(job.status)) {
            throw new BadRequestException('Only a paid job can be disputed.');
        }

        // Claim the dispute only while the held payment has no settlement
        // operation in progress. `stripeTransferId` temporarily carries a
        // deterministic release/refund claim token during Stripe settlement;
        // requiring it to be null makes dispute vs payout/refund races fail
        // closed instead of allowing both external money operations to run.
        await this.prisma.$transaction(async tx => {
            const actor = await permissions.job(userId, 'BOOK', jobId, tx, customerId);
            const locked = await tx.serviceJob.updateMany({
                where: { id: jobId, customerId, status: { in: disputable } }, data: { updatedAt: new Date() },
            });
            if (locked.count !== 1) throw new ConflictException('Job is no longer disputable.');
            const payment = await tx.servicePayment.findUnique({ where: { jobId } });
            if (!payment || ![ServicePaymentStatus.PAID, ServicePaymentStatus.RELEASED].includes(payment.status as any)
                || payment.stripeTransferId?.startsWith('claim:')) {
                throw new ConflictException('Settlement is already in progress; contact support to review the payment.');
            }
            await tx.serviceJob.updateMany({
                where: { id: jobId, customerId, status: { in: disputable } },
                data: { status: ServiceJobStatus.DISPUTED, cancelReason: reason?.trim() || null },
            });
            await permissions.audit(tx, actor, 'CUSTOMER_DISPUTE_OPENED', jobId);
        });

        await this.notifyAdmins('SERVICE_JOB_DISPUTED', 'Service job disputed',
            `"${job.title}" was disputed by the customer.${reason ? ` Reason: ${reason}` : ''}`, `/dashboard/admin/services?tab=disputes`);
        return { success: true };
    }

    async requestJobChange(userId: string, contractorId: string | null, jobId: string, dto: ServiceJobChangeDto) {
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: { payment: true, contractor: true } });
        if (!job) throw new NotFoundException('Job not found.');
        const customerActor = await this.customerActorForJob(userId, job.customerId, job.id);
        const customer = !!customerActor;
        if (!customer && (!contractorId || contractorId !== job.contractorId)) throw new ForbiddenException('Not a participant in this job.');
        // Existing direct booking history remains protected when new bookings are disabled.
        if (await this.prisma.marketplaceBooking.findUnique({ where: { jobId }, select: { jobId: true } })) {
            throw new ConflictException('Use the direct booking controls. Rescheduling requires a new availability check.');
        }
        const reason = dto.reason?.trim();
        if (!reason || reason.length < 3) throw new BadRequestException('Explain what needs to change.');
        if (job.status === ServiceJobStatus.ACCEPTED && ['CANCEL', 'CANNOT_ATTEND'].includes(dto.kind)) {
            return this.cancelUnpaidAcceptance(job, customer, reason, customer ? userId : undefined);
        }
        if (![ServiceJobStatus.PAID, ServiceJobStatus.IN_PROGRESS, ServiceJobStatus.COMPLETED, ServiceJobStatus.RELEASED].includes(job.status as any)) {
            throw new BadRequestException('This job already has a case open or is not eligible. Add evidence to an open case instead.');
        }
        const requestedFor = dto.kind === 'RESCHEDULE' ? parseFutureRequestedFor(dto.requestedFor) : null;
        // A completed job must not be rolled back to PAID/IN_PROGRESS through
        // a change request: that would discard completion evidence and bypass
        // payout/dispute review. Only unfinished paid work can be rescheduled.
        if (dto.kind === 'RESCHEDULE' && (!requestedFor
            || (job.status !== ServiceJobStatus.PAID && job.status !== ServiceJobStatus.IN_PROGRESS))) {
            throw new BadRequestException('Only unfinished paid work can be rescheduled. Choose a future date.');
        }
        const change = { kind: dto.kind, reason, requestedFor: requestedFor?.toISOString() ?? null,
            requestedById: userId, requestedByRole: customer ? 'customer' : 'provider', previousStatus: job.status,
            createdAt: new Date().toISOString(), resolved: false };
        await this.prisma.$transaction(async tx => {
            const actor = customer ? await this.customerPermissions().job(userId, 'BOOK', jobId, tx, job.customerId) : null;
            const locked = await tx.serviceJob.updateMany({ where: { id: jobId, status: job.status }, data: { updatedAt: new Date() } });
            if (locked.count !== 1) throw new ConflictException('Job state changed. Reload and try again.');
            const payment = await tx.servicePayment.findUnique({ where: { jobId } });
            if (!payment || payment.stripeTransferId?.startsWith('claim:')) throw new ConflictException('Payment settlement is in progress. Contact support for review.');
            await tx.serviceJob.update({ where: { id: jobId }, data: { status: ServiceJobStatus.DISPUTED, cancelReason: reason, changeRequest: change } });
            if (actor) await this.customerPermissions().audit(tx, actor, 'CUSTOMER_CHANGE_REQUESTED', jobId);
        });
        await this.notifyAdmins('SERVICE_JOB_CHANGE_REQUESTED', 'Service job needs review',
            `${job.title}: ${dto.kind}. ${reason}`, '/dashboard/admin/services?tab=disputes');
        const otherId = customer ? job.contractor?.userId : job.customerId;
        if (otherId) await this.notify(otherId, 'SERVICE_JOB_CHANGE_REQUESTED', 'Job change requested',
            `${job.title}: ${reason}. Any unreleased payment is held while this is resolved.`, customer ? `/dashboard/service/jobs/${jobId}` : `/services/jobs/${jobId}`);
        return { success: true };
    }

    async acceptReschedule(userId: string, contractorId: string | null, jobId: string) {
        const current = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, select: { customerId: true } });
        if (!current) throw new NotFoundException('Job not found.');
        const customer = await this.customerActorForJob(userId, current.customerId, jobId);
        await this.prisma.$transaction(async tx => {
            const actor = customer ? await this.customerPermissions().job(userId, 'BOOK', jobId, tx, current.customerId) : null;
            const locked = await tx.serviceJob.updateMany({ where: { id: jobId, status: ServiceJobStatus.DISPUTED }, data: { updatedAt: new Date() } });
            if (locked.count !== 1) throw new ConflictException('No open change request.');
            const job = await tx.serviceJob.findUnique({ where: { id: jobId }, include: { payment: true } });
            const request = job?.changeRequest as any;
            if (!job || (actor ? job.customerId !== actor.customerId : !contractorId || contractorId !== job.contractorId)) throw new ForbiddenException('Not your job.');
            const role = actor ? 'customer' : 'provider';
            if (!request || request.kind !== 'RESCHEDULE' || request.resolved || request.requestedByRole === role) throw new BadRequestException('Only the other party can accept this reschedule.');
            if (![ServiceJobStatus.PAID, ServiceJobStatus.IN_PROGRESS].includes(request.previousStatus)
                || job.completedAt || job.confirmedAt) {
                throw new ConflictException('Completed or settled work cannot be rescheduled. Contact support.');
            }
            if (job.payment?.status !== ServicePaymentStatus.PAID || job.payment.stripeTransferId || job.payment.externalDisputeId) throw new ConflictException('Payment requires review before rescheduling.');
            const date = parseFutureRequestedFor(request.requestedFor);
            await tx.serviceJob.update({ where: { id: jobId }, data: {
                status: request.previousStatus,
                completedAt: null, confirmedAt: null, requestedFor: date,
                changeRequest: { ...request, resolved: true, acceptedById: userId, acceptedAt: new Date().toISOString() },
            } });
            if (actor) await this.customerPermissions().audit(tx, actor, 'CUSTOMER_RESCHEDULE_ACCEPTED', jobId);
        });
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: { contractor: true } });
        for (const id of [job?.customerId, job?.contractor?.userId].filter(Boolean) as string[]) {
            await this.notify(id, 'SERVICE_JOB_RESCHEDULED', 'New service date agreed',
                `The new date for "${job?.title}" is agreed.`, id === job?.customerId ? `/services/jobs/${jobId}` : `/dashboard/service/jobs/${jobId}`);
        }
        return { success: true };
    }

    private async cancelUnpaidAcceptance(job: any, customer: boolean, reason: string, customerUserId?: string) {
        const authorize = async () => { if (customerUserId) await this.customerPermissions().job(customerUserId, 'BOOK', job.id, undefined, job.customerId); };
        if (!job.payment || job.payment.status !== ServicePaymentStatus.PENDING) throw new ConflictException('Payment state changed. Reload the job.');
        const stripe = await this.payments.getStripeClient();
        if (!job.payment.stripeCheckoutSessionId) throw new ConflictException('Checkout creation is in progress. Try again shortly.');
        const session = await stripe.checkout.sessions.retrieve(job.payment.stripeCheckoutSessionId);
        if (session.payment_status === 'paid') {
            await this.payments.validateServiceCheckoutReceipt(session, job.id, job.payment.id);
            await this.markPaid(job.id, job.payment.id, typeof session.payment_intent === 'string' ? session.payment_intent : null);
            throw new ConflictException('Payment was received. Reload and report the problem so the funds can be held for review.');
        }
        await authorize();
        if (session.status === 'open') {
            const expired = await stripe.checkout.sessions.expire(session.id);
            if (expired.status !== 'expired') throw new ConflictException('Payment is processing. Please wait for confirmation.');
        } else if (session.status !== 'expired') throw new ConflictException('Payment is processing. Please wait for confirmation.');
        await this.prisma.$transaction(async tx => {
            const actor = customerUserId ? await this.customerPermissions().job(customerUserId, 'BOOK', job.id, tx, job.customerId) : null;
            const locked = await tx.serviceJob.updateMany({ where: { id: job.id, status: ServiceJobStatus.ACCEPTED }, data: { updatedAt: new Date() } });
            if (locked.count !== 1) throw new ConflictException('Job state changed.');
            const payment = await tx.servicePayment.findUnique({ where: { id: job.payment.id } });
            if (payment?.status !== ServicePaymentStatus.PENDING) throw new ConflictException('Payment is no longer unpaid.');
            await tx.serviceJob.update({ where: { id: job.id }, data: {
                status: customer ? ServiceJobStatus.CANCELLED : ServiceJobStatus.OPEN,
                acceptedQuoteId: null, contractorId: null, agreedAmountPence: null,
                platformFeeRate: null, platformFeePence: null, contractorAmountPence: null, acceptedAt: null,
                cancelledAt: customer ? new Date() : null, cancelReason: reason,
                expiresAt: new Date(Math.max(new Date(job.expiresAt).getTime(), Date.now() + 86400000)),
            } });
            await tx.serviceQuote.updateMany({ where: { jobId: job.id, status: ServiceQuoteStatus.ACCEPTED }, data: { status: ServiceQuoteStatus.WITHDRAWN } });
            if (!customer) await tx.serviceQuote.updateMany({ where: { jobId: job.id, status: ServiceQuoteStatus.DECLINED,
                OR: [{ validUntil: null }, { validUntil: { gt: new Date() } }] }, data: { status: ServiceQuoteStatus.ACTIVE } });
            await tx.servicePayment.delete({ where: { id: payment!.id } });
            if (actor) await this.customerPermissions().audit(tx, actor, 'CUSTOMER_UNPAID_JOB_CANCELLED', job.id);
        });
        await this.notify(job.customerId, 'SERVICE_JOB_CHANGED', customer ? 'Unpaid job cancelled' : 'Provider cannot attend',
            customer ? reason : `${reason}. Your unpaid job is open again for another provider.`, `/services/jobs/${job.id}`);
        return { success: true };
    }

    // ── Jobs: contractor ───────────────────────────────────────────────────

    async feedPage(
        contractorProfileId: string,
        approved: ServiceType[],
        serviceType?: ServiceType,
        options: { limit?: number; cursor?: string } = {},
    ) {
        if (serviceType && !Object.values(ServiceType).includes(serviceType)) {
            throw new BadRequestException(`Unknown service type "${serviceType}"`);
        }
        const types = serviceType ? approved.filter((type) => type === serviceType) : approved;
        if (types.length === 0) return { items: [], nextCursor: null };

        const capabilities = await this.prisma.contractorCapability.findMany({
            where: {
                contractorId: contractorProfileId,
                serviceType: { in: types },
                ...verifiedCapabilityWhere(new Date()),
                AND: [dealerServiceEligibilityWhere()],
            },
            select: {
                serviceType: true,
                jobNationwide: true,
                jobPostcodeAreas: true,
            },
        });

        const coverage = capabilities
            .map((capability: any) => {
                const legacyFixture =
                    capability.jobNationwide === undefined
                    && capability.jobPostcodeAreas === undefined;
                if (legacyFixture || capability.jobNationwide) {
                    return { serviceType: capability.serviceType };
                }
                const areas = (capability.jobPostcodeAreas ?? [])
                    .map((area: string) => area.toUpperCase())
                    .filter(Boolean);
                return areas.length
                    ? {
                        serviceType: capability.serviceType,
                        workPostcodeArea: { in: areas },
                    }
                    : null;
            })
            .filter(Boolean) as Prisma.ServiceJobWhereInput[];

        if (coverage.length === 0) return { items: [], nextCursor: null };

        const limit = boundedServiceLimit(options.limit);
        const cursor = decodeServiceCursor(options.cursor);
        const cursorDate = cursor ? new Date(cursor.at) : null;
        const olderWithinPriority = cursorDate
            ? {
                OR: [
                    { createdAt: { lt: cursorDate } },
                    { createdAt: cursorDate, id: { lt: cursor!.id } },
                ],
            }
            : null;
        const cursorFilter: Prisma.ServiceJobWhereInput | null = cursorDate
            ? cursor!.priority === true
                ? {
                    OR: [
                        { isRecovery: true, ...olderWithinPriority },
                        { isRecovery: false },
                    ],
                }
                : { isRecovery: false, ...olderWithinPriority }
            : null;

        const jobs = await this.prisma.serviceJob.findMany({
            where: {
                status: ServiceJobStatus.OPEN,
                expiresAt: { gt: new Date() },
                AND: [
                    { OR: coverage },
                    ...(cursorFilter ? [cursorFilter] : []),
                ],
            },
            orderBy: [{ isRecovery: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
            include: {
                vehicles: true,
                customer: { select: CUSTOMER_PUBLIC },
                quotes: { where: { contractorId: contractorProfileId }, take: 1 },
                _count: { select: { quotes: { where: { status: ServiceQuoteStatus.ACTIVE } } } },
            },
        });

        const page = makeServicePage(jobs, limit, (job) => ({
            at: job.createdAt.toISOString(),
            id: job.id,
            priority: job.isRecovery,
        }));
        return {
            ...page,
            items: page.items.map((job) => this.redact(job, false)),
        };
    }

    /** Compatibility helper for internal/tests; HTTP feed uses cursor pages. */
    async feed(contractorProfileId: string, approved: ServiceType[], serviceType?: ServiceType) {
        return (await this.feedPage(contractorProfileId, approved, serviceType, { limit: 50 })).items;
    }

    async assignedPage(
        contractorProfileId: string,
        approved: ServiceType[],
        options: { limit?: number; cursor?: string; serviceType?: ServiceType } = {},
    ) {
        // Only service types already authorised for this business/team member.
        // Approved here is the actor's accessible history, NOT a fresh/new-quote gate:
        // an expired insurance verification must not hide previously accepted jobs.
        if (options.serviceType && !JOB_SERVICE_AREAS.includes(options.serviceType)) {
            throw new BadRequestException('Unknown job service type.');
        }
        const types = options.serviceType
            ? approved.filter(type => type === options.serviceType)
            : approved.filter(type => JOB_SERVICE_AREAS.includes(type));
        if (!types.length) return { items: [], nextCursor: null };
        const limit = boundedServiceLimit(options.limit);
        const cursor = decodeServiceCursor(options.cursor);
        const cursorDate = cursor ? new Date(cursor.at) : null;
        const jobs = await this.prisma.serviceJob.findMany({
            where: {
                contractorId: contractorProfileId,
                serviceType: { in: types },
                ...(cursorDate ? {
                    OR: [
                        { updatedAt: { lt: cursorDate } },
                        { updatedAt: cursorDate, id: { lt: cursor!.id } },
                    ],
                } : {}),
            },
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            take: limit + 1,
            include: { vehicles: true, customer: { select: CUSTOMER_PRIVATE }, payment: true },
        });
        const page = makeServicePage(jobs, limit, (job) => ({
            at: job.updatedAt.toISOString(),
            id: job.id,
        }));
        return {
            ...page,
            items: (await this.directBookingMetadata(page.items)).map((job) => this.redact(job, this.contactUnlocked(job.payment?.status))),
        };
    }

    /** Compatibility helper for internal/tests; HTTP assigned list is paginated. */
    async assigned(contractorProfileId: string, approved: ServiceType[] = JOB_SERVICE_TYPES as unknown as ServiceType[]) {
        return (await this.assignedPage(contractorProfileId, approved, { limit: 50 })).items;
    }

    async upsertQuote(contractorProfileId: string, approved: ServiceType[], userId: string, jobId: string, dto: UpsertQuoteDto) {
        // Mirror the validated DTO even for internal callers: no fractional
        // pence, negative, non-finite, or over-cap amount reaches a quote write.
        if (!Number.isSafeInteger(dto.amountPence) || dto.amountPence < 100 || dto.amountPence > 5_000_000) {
            throw new BadRequestException('Quote must be a whole-pence amount between £1 and £50,000.');
        }
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: { customer: true } });
        if (!job) throw new NotFoundException('Job not found');
        if (job.status !== ServiceJobStatus.OPEN || job.expiresAt < new Date()) {
            throw new BadRequestException('This job is no longer accepting quotes.');
        }
        if (!approved.includes(job.serviceType)) {
            throw new ForbiddenException(`You are not approved for ${this.label(job.serviceType)} jobs.`);
        }
        if (!(await this.capabilityAllowsJob(
            contractorProfileId,
            job.serviceType,
            this.jobArea(job),
        ))) {
            throw new ForbiddenException('This job is outside your approved TradeXchange service area.');
        }
        await this.assertProviderPayoutReadyForNewWork(contractorProfileId);
        if (job.customerId === userId) throw new BadRequestException('You cannot quote on your own job.');

        const validUntil = dto.validUntil ? new Date(dto.validUntil) : null;
        if (validUntil && validUntil <= new Date()) {
            throw new BadRequestException('Quote validity must be in the future.');
        }

        const existing = await this.prisma.serviceQuote.findUnique({
            where: { jobId_contractorId: { jobId, contractorId: contractorProfileId } },
        });
        // Reactivating a withdrawn, declined or expired quote is a new offer,
        // not an edit to a quote the customer can still accept.
        const isNew = existing?.status !== ServiceQuoteStatus.ACTIVE;

        const quote = await this.prisma.$transaction(async (tx) => {
            const locked = await tx.serviceJob.updateMany({
                where: { id: jobId, status: ServiceJobStatus.OPEN, expiresAt: { gt: new Date() } },
                data: { updatedAt: new Date() },
            });
            if (locked.count !== 1) throw new ConflictException('This job is no longer open for quotes.');
            return tx.serviceQuote.upsert({
            where: { jobId_contractorId: { jobId, contractorId: contractorProfileId } },
            create: {
                jobId, contractorId: contractorProfileId, submittedById: userId,
                amountPence: dto.amountPence, message: dto.message?.trim() || null,
                validUntil,
            },
            update: {
                amountPence: dto.amountPence, message: dto.message?.trim() || null,
                validUntil,
                status: ServiceQuoteStatus.ACTIVE, submittedById: userId,
            },
            });
        });

        const profile = await this.prisma.contractorProfile.findUnique({ where: { id: contractorProfileId }, select: { businessName: true } });
        const who = profile?.businessName || 'A provider';
        await this.notify(job.customerId, 'SERVICE_QUOTE_RECEIVED', isNew ? 'New quote' : 'Quote updated',
            `${who} quoted ${gbp(dto.amountPence)} for "${job.title}".`, `/services/jobs/${jobId}`,
            isNew ? { dedicatedServiceEmail: true } : undefined);
        if (isNew) {
            this.sendEmail(job.customer.email, job.customer.firstName, `New quote: ${gbp(dto.amountPence)} for ${job.title}`,
                `<p><strong>${escapeHtml(who)}</strong> has quoted <strong>${gbp(dto.amountPence)}</strong>.</p>${dto.message ? `<p style="color:#94a3b8">"${escapeHtml(dto.message)}"</p>` : ''}`,
                'Compare quotes', `/services/jobs/${jobId}`);
        }
        return quote;
    }

    async withdrawQuote(contractorProfileId: string, jobId: string) {
        const q = await this.prisma.serviceQuote.findUnique({
            where: { jobId_contractorId: { jobId, contractorId: contractorProfileId } },
        });
        if (!q) throw new NotFoundException('No quote to withdraw');
        if (q.status !== ServiceQuoteStatus.ACTIVE) throw new BadRequestException('Only an active quote can be withdrawn.');
        await this.prisma.$transaction(async (tx) => {
            const locked = await tx.serviceJob.updateMany({
                where: { id: jobId, status: ServiceJobStatus.OPEN }, data: { updatedAt: new Date() },
            });
            if (locked.count !== 1) throw new ConflictException('The job has already been accepted or closed.');
            const changed = await tx.serviceQuote.updateMany({
                where: { id: q.id, status: ServiceQuoteStatus.ACTIVE },
                data: { status: ServiceQuoteStatus.WITHDRAWN },
            });
            if (changed.count !== 1) throw new ConflictException('The quote changed before withdrawal.');
        });
        return { success: true };
    }

    async startJob(contractorProfileId: string, jobId: string) {
        const job = await this.assignedJob(contractorProfileId, jobId);
        if (
            job.status !== ServiceJobStatus.PAID ||
            job.startedAt ||
            job.completedAt ||
            job.confirmedAt
        ) {
            throw new BadRequestException('This paid job is not in a clean state to start.');
        }

        const startedAt = new Date();
        const started = await this.prisma.serviceJob.updateMany({
            where: {
                id: jobId,
                contractorId: contractorProfileId,
                status: ServiceJobStatus.PAID,
                startedAt: null,
                completedAt: null,
                confirmedAt: null,
            },
            data: { status: ServiceJobStatus.IN_PROGRESS, startedAt },
        });
        if (started.count !== 1) {
            throw new ConflictException('The job state changed before it could be started.');
        }

        await this.notify(job.customerId, 'SERVICE_JOB_STARTED', 'Job started',
            `Your provider has started "${job.title}".`, `/services/jobs/${jobId}`);
        return { success: true };
    }

    async completeJob(contractorProfileId: string, jobId: string, dto: CompleteJobDto = {}, actorId?: string) {
        const job = await this.assignedJob(contractorProfileId, jobId);
        if (
            job.status !== ServiceJobStatus.IN_PROGRESS ||
            !job.startedAt ||
            job.completedAt ||
            job.confirmedAt
        ) {
            throw new BadRequestException('Start this job before marking it complete.');
        }

        if (job.serviceType === ServiceType.INSPECTION) {
            if (!dto.inspectionOutcome) {
                throw new BadRequestException('Inspection outcome is required before completing an inspection.');
            }
            if (
                dto.inspectionOutcome === InspectionOutcome.FAULTS_FOUND
                && !dto.inspectionSummary?.trim()
            ) {
                throw new BadRequestException('Describe the faults found before completing the inspection.');
            }
        } else if (dto.inspectionOutcome || dto.inspectionSummary) {
            throw new BadRequestException('Inspection outcome fields are only valid for inspection jobs.');
        }

        const completedAt = new Date();
        if (completedAt < job.startedAt) {
            throw new ConflictException('The job completion time cannot be before its start time.');
        }

        const writeCompletion = (db: Pick<Prisma.TransactionClient, 'serviceJob'>) => db.serviceJob.updateMany({
            where: {
                id: jobId,
                contractorId: contractorProfileId,
                status: ServiceJobStatus.IN_PROGRESS,
                startedAt: job.startedAt,
                completedAt: null,
                confirmedAt: null,
            },
            data: {
                status: ServiceJobStatus.COMPLETED,
                completedAt,
                ...(job.serviceType === ServiceType.INSPECTION ? {
                    inspectionOutcome: dto.inspectionOutcome!,
                    inspectionSummary: dto.inspectionSummary?.trim() || null,
                } : {}),
            },
        });
        const completed = job.marketplaceBooking?.completionPolicyVersion === 1
            ? await completeWithProof(this.prisma, contractorProfileId, jobId, actorId, dto, writeCompletion)
            : await writeCompletion(this.prisma);
        if (completed.count !== 1) {
            throw new ConflictException('The job state changed before it could be marked complete.');
        }

        const manual = needsCustomerConfirmation(job.marketplaceBooking?.hold?.quotation?.details, !!job.payment?.feePolicy);
        const timing = manual
            ? 'Customer confirmation is required. Automatic release is disabled for this booking.'
            : `Payment may be released after ${AUTO_CONFIRM_HOURS} hours if there is no dispute and payment checks pass.`;
        const completionMessage = job.serviceType === ServiceType.INSPECTION
            ? dto.inspectionOutcome === InspectionOutcome.FAULTS_FOUND
                ? `Your inspector completed "${job.title}" and recorded faults. Review the inspection before handover; an eligible auction purchase can now be refused.`
                : `Your inspector completed "${job.title}" and recorded no refusal-triggering faults. Review the inspection before confirming.`
            : `Your provider marked "${job.title}" complete. Review the work before confirming.`;

        await this.notify(job.customerId, 'SERVICE_JOB_COMPLETED', 'Please confirm completion',
            completionMessage + ' ' + timing,
            `/services/jobs/${jobId}`);
        this.sendEmail(job.customer.email, job.customer.firstName, `Is "${job.title}" done?`,
            `<p>Your provider has marked the job complete. Check the work before confirming payment release. If something is wrong, raise a dispute promptly.</p><p>${timing}</p>`,
            'Confirm completion', `/services/jobs/${jobId}`);
        return { success: true };
    }

    async contractorProfileIdFor(userId: string): Promise<string | null> {
        const p = await this.prisma.contractorProfile.findUnique({ where: { userId }, select: { id: true } });
        return p?.id ?? null;
    }

    async getJob(viewer: Viewer, jobId: string) {
        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            include: {
                vehicles: { include: { listing: { select: { id: true, slug: true, title: true } } } },
                customer: { select: CUSTOMER_PRIVATE },
                contractor: { select: CONTRACTOR_PRIVATE },
                quotes: {
                    orderBy: { amountPence: 'asc' },
                    include: { contractor: { select: CONTRACTOR_PUBLIC } },
                },
                payment: { include: { feePolicy: { select: { paymentId: true } } } },
            },
        });
        if (!job) throw new NotFoundException('Job not found');

        const customerActor = viewer.role === UserRole.ADMIN ? null : await this.customerActorForJob(viewer.userId, job.customerId, job.id);
        const isCustomer = !!customerActor;
        const isAdmin = viewer.role === UserRole.ADMIN;
        const isAccepted = !!viewer.contractorProfileId && job.contractorId === viewer.contractorProfileId;
        const hasQuoted = !!viewer.contractorProfileId && job.quotes.some((q) => q.contractorId === viewer.contractorProfileId);
        let isEligible = false;
        if (viewer.contractorProfileId && job.status === ServiceJobStatus.OPEN) {
            isEligible = await this.capabilityAllowsJob(
                viewer.contractorProfileId,
                job.serviceType,
                this.jobArea(job),
            );
        }

        if (!isCustomer && !isAdmin && !isAccepted && !hasQuoted && !isEligible) {
            throw new ForbiddenException('You do not have access to this job.');
        }

        const contactsUnlocked = this.contactUnlocked(job.payment?.status);
        const canSeeCustomerContact = isCustomer || isAdmin || (isAccepted && contactsUnlocked);
        const canSeeContractorContact = isAdmin || isAccepted || (isCustomer && contactsUnlocked);
        const quotes = (isCustomer || isAdmin)
            ? job.quotes
            : job.quotes.filter((q) => q.contractorId === viewer.contractorProfileId);

        const { feePolicy, ...publicPayment } = job.payment ?? {};
        let shaped = this.redact({ ...job, payment: job.payment ? publicPayment : null, quotes }, canSeeCustomerContact) as any;
        if (!canSeeContractorContact && shaped.contractor) {
            shaped = { ...shaped, contractor: this.contractorPublicView(shaped.contractor) };
        }

        let review: any = null;
        if ((isCustomer || isAdmin) && job.status === ServiceJobStatus.RELEASED) {
            const reviews = await this.prisma.$queryRaw<any[]>(Prisma.sql`
                SELECT
                    r."id", r."jobId", r."customerId", r."contractorId",
                    r."rating", r."comment", r."createdAt", r."updatedAt"
                FROM "service_reviews" r
                WHERE r."jobId" = ${jobId}
                LIMIT 1
            `);
            review = reviews[0] ?? null;
        }

        const eligibleProviderCount = job.status === ServiceJobStatus.OPEN
            ? await this.eligibleProviderCountForJob(job.serviceType, this.jobArea(job))
            : null;
        // Presentation may only offer a quote when the business capability is
        // current AND this user can quote. The mutation still re-checks all
        // eligibility, payment readiness and race conditions authoritatively.
        const canQuote = !!viewer.contractorProfileId
            && !!isEligible
            && viewer.quoteAllowedByActor !== false
            && job.status === ServiceJobStatus.OPEN
            && job.expiresAt > new Date()
            && !isCustomer && !isAdmin
            && job.customerId !== viewer.businessOwnerUserId;
        // A verified capability can expire while an ACTIVE quote still
        // exists. Allow an authorised provider to withdraw that existing offer
        // without giving them permission to submit new quotes.
        const canWithdrawQuote = !!viewer.contractorProfileId
            && viewer.quoteAllowedByActor !== false
            && job.status === ServiceJobStatus.OPEN
            && job.quotes.some(q => q.contractorId === viewer.contractorProfileId
                && q.status === ServiceQuoteStatus.ACTIVE);

        const bookingPolicy = await this.prisma.marketplaceBooking.findUnique({ where: { jobId }, select: {
            jobId: true, completionPolicyVersion: true, hold:{select:{quotation:{select:{details:true}}}},
        } });
        if (job.payment && hasCustomerCharge(bookingPolicy?.hold?.quotation?.details)) {
            // A null marker prevents legacy arithmetic on uncertain or adjusted payments.
            // Never return quotation details, private consent or processor evidence.
            const {id,grossPence,platformFeePence,contractorPence,platformFeeRate,status,
                paidAt,releasedAt,refundedAt,refundAmountPence,stripeRefundStatus,externalDisputeStatus}=job.payment;
            shaped.payment = {id,grossPence,platformFeePence,contractorPence,platformFeeRate,status,
                paidAt,releasedAt,refundedAt,refundAmountPence,stripeRefundStatus,externalDisputeStatus,customerPricing:null};
            if ((isCustomer || isAccepted || isAdmin) && (job.status==='DISPUTED' || !!job.payment.refundedAt) &&
                customerCheckoutTest(this.config)) {
                // Expose only the state. The claim, administrator and Stripe references stay private.
                const [schema]=await this.prisma.$queryRaw<{available:boolean}[]>(Prisma.sql`
                    SELECT to_regclass('service_settlement_operations') IS NOT NULL AS available`);
                const pending=!schema.available ? [] : await this.prisma.$queryRaw<{id:string}[]>(Prisma.sql`
                    SELECT id FROM ${refundHistory(this.config)} s WHERE "jobId"=${jobId}
                    AND "paymentId"=${job.payment.id} AND status IN ('STARTED','REQUIRES_RECONCILIATION')
                    AND "externalReference" LIKE 'qa-refund-v1:%' LIMIT 1`);
                if (pending.length) shaped.refundReviewPending=true;
            }
            if (!shaped.refundReviewPending && isCustomer && job.payment.refundedAt && customerCheckoutTest(this.config) && this.payments.isStripeInTestMode()) {
                try {
                    shaped.customerRefundRows = await verifiedCustomerRefundRows(this.prisma,this.config,
                        job.payment.id,await this.payments.getStripeClient());
                } catch {
                    // Keep the existing unverified message if any movement is unresolved.
                }
            }
            if (!shaped.refundReviewPending && (isCustomer || isAccepted || isAdmin) && !job.payment.externalDisputeId &&
                !job.payment.externalDisputeStatus && !job.payment.stripeRefundId &&
                !job.payment.stripeRefundStatus && !job.payment.refundAmountPence && !job.payment.refundedAt &&
                !job.payment.stripeReversalId && ['PENDING','PAID','RELEASED'].includes(job.payment.status)) {
                try {
                    const price = await customerCheckoutPrice(this.prisma,job.payment.id);
                    shaped.payment.customerPricing = {supplierPricePence:price.supplierPricePence,
                        customerServiceChargePence:price.customerServiceChargePence};
                } catch {
                    // Keep job access available while withholding an unverified breakdown.
                }
            }
        }
        const directBooking = !!bookingPolicy;
        const canPay = isCustomer && !!await this.customerActorForJob(viewer.userId, job.customerId, job.id, 'PAY');
        if (isCustomer) await this.customerPermissions().job(viewer.userId, 'BOOK', job.id, undefined, job.customerId);
        return {
            ...shaped,
            ...(!shaped.refundReviewPending && viewer.includeSupplierStatement && isAccepted && !isCustomer && !isAdmin && job.contractorId && directBooking
                ? { supplierStatement: await this.supplierStatement(viewer.userId, job.contractorId, jobId) } : {}),
            directBooking,
            requiresCustomerConfirmation: needsCustomerConfirmation(bookingPolicy?.hold?.quotation?.details, !!feePolicy),
            requiresCompletionProof: bookingPolicy?.completionPolicyVersion === 1,
            customerPermissions: { canBook: isCustomer, canPay },
            canQuote,
            canWithdrawQuote,
            review,
            eligibleProviderCount,
            canReview: isCustomer && job.status === ServiceJobStatus.RELEASED && !review,
            viewerRole: isCustomer ? 'customer' : isAccepted ? 'contractor' : isAdmin ? 'admin' : 'bidder',
        };
    }

    async createServiceReview(userId: string, jobId: string, dto: CreateServiceReviewDto) {
        const comment = dto.comment?.trim().slice(0, 2000) || null;

        try {
            return await this.prisma.$transaction(async (tx) => {
                const permissions = this.customerPermissions();
                const actor = await permissions.job(userId, 'BOOK', jobId, tx);
                const customerId = actor.customerId;
                const job = await tx.serviceJob.findUnique({
                    where: { id: jobId },
                    select: {
                        customerId: true,
                        contractorId: true,
                        status: true,
                        payment: { select: { status: true } },
                    },
                });
                if (!job) throw new NotFoundException('Job not found');
                if (job.customerId !== customerId) throw new ForbiddenException('Only the customer who booked this job can review it.');
                if (!job.contractorId) throw new BadRequestException('This job has no provider to review.');
                if (job.status !== ServiceJobStatus.RELEASED || job.payment?.status !== ServicePaymentStatus.RELEASED) {
                    throw new BadRequestException('You can review a service only after the completed job payment has been released.');
                }

                const existing = await tx.$queryRaw<any[]>(Prisma.sql`
                    SELECT "id" FROM "service_reviews" WHERE "jobId" = ${jobId} LIMIT 1
                `);
                if (existing.length) throw new ConflictException('This service job has already been reviewed.');

                const created = await tx.$queryRaw<any[]>(Prisma.sql`
                    INSERT INTO "service_reviews"
                        ("jobId", "customerId", "contractorId", "rating", "comment")
                    VALUES (
                        ${jobId},
                        ${customerId},
                        ${job.contractorId},
                        ${dto.rating},
                        ${comment}
                    )
                    RETURNING
                        "id", "jobId", "customerId", "contractorId",
                        "rating", "comment", "createdAt", "updatedAt"
                `);
                await permissions.audit(tx, actor, 'CUSTOMER_REVIEW_CREATED', jobId);
                return created[0];
            });
        } catch (error: any) {
            if (error instanceof NotFoundException || error instanceof ForbiddenException
                || error instanceof BadRequestException || error instanceof ConflictException) {
                throw error;
            }
            if (String(error?.message || '').toLowerCase().includes('unique')) {
                throw new ConflictException('This service job has already been reviewed.');
            }
            throw error;
        }
    }

    async adminListJobs(
        input?: ServiceJobStatus | { status?: ServiceJobStatus; serviceType?: ServiceType; q?: string; page?: number; limit?: number },
    ) {
        const filters: { status?: ServiceJobStatus; serviceType?: ServiceType; q?: string; page?: number; limit?: number } =
            typeof input === 'string' ? { status: input as ServiceJobStatus } : (input ?? {});
        const { status, serviceType } = filters;
        const q = filters.q?.trim().slice(0, 100) || undefined;
        const page = filters.page ?? 1;
        const limit = filters.limit ?? 200;
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
            throw new BadRequestException('Use a positive page and a limit between 1 and 200.');
        }

        if (status && !Object.values(ServiceJobStatus).includes(status)) {
            throw new BadRequestException(`Unknown status "${status}"`);
        }
        if (serviceType && !(JOB_SERVICE_TYPES as readonly ServiceType[]).includes(serviceType)) {
            throw new BadRequestException(`Unknown paid-job service type "${serviceType}"`);
        }

        return this.prisma.serviceJob.findMany({
            where: {
                ...(status ? { status } : {}),
                ...(serviceType ? { serviceType } : {}),
                ...(q ? {
                    OR: [
                        { title: { contains: q, mode: 'insensitive' } },
                        { description: { contains: q, mode: 'insensitive' } },
                        { vehicles: { some: { OR: [
                            { registration: { contains: q.replace(/\s/g, ''), mode: 'insensitive' } },
                            { make: { contains: q, mode: 'insensitive' } },
                            { model: { contains: q, mode: 'insensitive' } },
                        ] } } },
                        {
                            customer: {
                                is: {
                                    OR: [
                                        { email: { contains: q, mode: 'insensitive' } },
                                        { firstName: { contains: q, mode: 'insensitive' } },
                                        { lastName: { contains: q, mode: 'insensitive' } },
                                    ],
                                },
                            },
                        },
                        {
                            contractor: {
                                is: {
                                    OR: [
                                        { businessName: { contains: q, mode: 'insensitive' } },
                                        {
                                            user: {
                                                is: {
                                                    OR: [
                                                        { email: { contains: q, mode: 'insensitive' } },
                                                        { firstName: { contains: q, mode: 'insensitive' } },
                                                        { lastName: { contains: q, mode: 'insensitive' } },
                                                    ],
                                                },
                                            },
                                        },
                                    ],
                                },
                            },
                        },
                    ],
                } : {}),
            },
            orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
            skip: (page - 1) * limit,
            take: limit,
            include: {
                customer: { select: CUSTOMER_PRIVATE },
                contractor: { select: CONTRACTOR_PRIVATE },
                vehicles: { orderBy: { id: 'asc' } },
                payment: true,
                _count: { select: { quotes: true, vehicles: true } },
            },
        });
    }

    async adminResolveDispute(adminId: string, jobId: string, dto: ResolveDisputeDto) {
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: { payment: true,
            marketplaceBooking: { include: { hold: { include: { quotation: true } } } } } });
        if (!job?.payment) throw new BadRequestException('No payment to resolve.');
        assertQuotationFeeSettlementReady(job.marketplaceBooking?.hold.quotation.details);
        this.assertRefundReviewClear(job.payment);
        if (job.status !== ServiceJobStatus.DISPUTED) throw new BadRequestException('Job is not disputed.');
        if (job.payment.externalDisputeId && !['won', 'warning_closed'].includes(job.payment.externalDisputeStatus || '')) {
            throw new ConflictException('A bank dispute is open or lost. Reconcile it with Stripe before settling this case.');
        }
        if (dto.outcome === 'RELEASE') {
            if (job.payment.status === ServicePaymentStatus.RELEASED && !job.payment.stripeTransferId?.startsWith('claim:')) {
                if (!job.payment.stripeTransferId) throw new ConflictException('Missing provider transfer. Reconcile before closing this case.');
                const stripe = await this.payments.getStripeClient();
                const transfer = await stripe.transfers.retrieve(job.payment.stripeTransferId);
                if (transfer.amount - (transfer.amount_reversed || 0) !== job.payment.contractorPence) throw new ConflictException('Provider transfer was reversed or adjusted. Reconcile before closing this case.');
                await this.prisma.$transaction(async tx => {
                    await tx.$queryRaw`SELECT id FROM service_jobs WHERE id = ${jobId} FOR UPDATE`;
                    await tx.$queryRaw`SELECT id FROM service_payments WHERE id = ${job.payment!.id} FOR UPDATE`;
                    const current = await tx.servicePayment.findUnique({ where: { id: job.payment!.id } });
                    if (!current || current.status !== ServicePaymentStatus.RELEASED
                        || current.stripeTransferId !== job.payment!.stripeTransferId
                        || current.contractorPence !== job.payment!.contractorPence)
                        throw new ConflictException('Settlement changed; reconcile before closing this case.');
                    this.assertRefundReviewClear(current);
                    if (current.externalDisputeId && !['won', 'warning_closed'].includes(current.externalDisputeStatus || ''))
                        throw new ConflictException('A bank dispute is open or lost. Reconcile it with Stripe before settling this case.');
                    const closed = await tx.serviceJob.updateMany({ where: { id: jobId, status: ServiceJobStatus.DISPUTED },
                        data: { status: ServiceJobStatus.RELEASED } });
                    if (closed.count !== 1) throw new ConflictException('Case state changed during settlement.');
                });
                return { success: true, transferId: job.payment.stripeTransferId };
            }
            return this.release(jobId, `admin ${adminId} resolved dispute in favour of the provider`, true);
        }
        const amount = dto.outcome === 'PARTIAL_REFUND' ? dto.refundAmountPence : job.payment.grossPence;
        if (!Number.isSafeInteger(amount) || amount! <= 0 || amount! > job.payment.grossPence
            || (dto.outcome === 'PARTIAL_REFUND' && amount === job.payment.grossPence)) {
            throw new BadRequestException('Enter a refund amount in pence, smaller than the full payment for a partial refund.');
        }
        const payment = job.payment;
        if (!payment.stripePaymentIntentId) throw new BadRequestException('Missing payment intent; reconcile before refunding.');
        if (![ServicePaymentStatus.PAID, ServicePaymentStatus.RELEASED].includes(payment.status as any)) {
            throw new BadRequestException('Payment is not available for settlement.');
        }
        if (payment.refundedAt) throw new ConflictException('This payment already has a confirmed refund. Further adjustments require Stripe reconciliation; do not create another refund blindly.');
        const claimToken = `claim:refund:${payment.id}`;
        if (payment.stripeTransferId?.startsWith('claim:') && payment.stripeTransferId !== claimToken) {
            throw new ConflictException('Another settlement is unresolved.');
        }
        if (payment.stripeTransferId === claimToken && payment.refundAmountPence !== amount) {
            throw new ConflictException('An unresolved refund cannot change amount. Retry the original resolution.');
        }
        const startedAt = payment.stripeTransferId === claimToken ? payment.settlementStartedAt : new Date();
        if (!startedAt) throw new ConflictException('Legacy refund requires reconciliation.');
        const originalTransfer = payment.originalTransferId
            ?? (payment.status === ServicePaymentStatus.RELEASED && !payment.stripeTransferId?.startsWith('claim:') ? payment.stripeTransferId : null);
        if (payment.stripeTransferId !== claimToken) {
            await this.prisma.$transaction(async tx => {
                const locked = await tx.serviceJob.updateMany({ where: { id: jobId, status: ServiceJobStatus.DISPUTED }, data: { updatedAt: new Date() } });
                if (locked.count !== 1) throw new ConflictException('Job state changed.');
                const claimed = await tx.servicePayment.updateMany({
                    where: { id: payment.id, status: payment.status, stripeTransferId: payment.stripeTransferId, refundAmountPence: 0, OR: [{ externalDisputeStatus: null }, { externalDisputeStatus: { in: ['won', 'warning_closed'] } }] },
                    data: { stripeTransferId: claimToken, settlementStartedAt: new Date(), refundAmountPence: amount, originalTransferId: originalTransfer, settlementTransferId: null },
                });
                if (claimed.count !== 1) throw new ConflictException('Payment already has a settlement or refund.');
            });
        }
        const stripe = await this.payments.getStripeClient();
        const remaining = payment.grossPence - amount!;
        const split = this.split(remaining);
        // A post-payout refund first recovers the provider share. A failed/unknown
        // reversal keeps the case locked rather than spending another customer's funds.
        let reversalId = payment.stripeReversalId;
        if (originalTransfer && !reversalId) {
            this.assertSettlementRetryWindow(startedAt);
            const reversal = await stripe.transfers.createReversal(originalTransfer, {
                amount: payment.contractorPence - split.contractorPence,
                metadata: { serviceJobId: jobId, servicePaymentId: payment.id },
            }, { idempotencyKey: `service-job-reversal-${payment.id}` });
            const reversalRecorded = await this.prisma.servicePayment.updateMany({
                // A webhook can finish the claim while the Stripe request is in flight.
                where: { id: payment.id, stripeTransferId: claimToken, refundAmountPence: amount },
                data: { stripeReversalId: reversal.id },
            });
            if (reversalRecorded.count !== 1) throw new ConflictException('Refund reconciliation already changed the payment claim.');
            reversalId = reversal.id;
        }
        if (originalTransfer) await this.assertRefundTransfer(stripe, payment, originalTransfer, amount!, reversalId);
        let refund;
        if (payment.stripeRefundId) {
            refund = await stripe.refunds.retrieve(payment.stripeRefundId);
        } else {
            this.assertSettlementRetryWindow(startedAt);
            refund = await stripe.refunds.create({
                payment_intent: payment.stripePaymentIntentId,
                amount: amount!,
                metadata: { serviceJobId: jobId, servicePaymentId: payment.id },
            }, { idempotencyKey: `service-job-refund-${payment.id}` });
        }
        const refundIntent = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
        if (refundIntent !== payment.stripePaymentIntentId || refund.amount !== amount) throw new ConflictException('Stripe refund does not match the claimed payment and amount.');
        const refundRecorded = await this.prisma.servicePayment.updateMany({
            // A webhook can finish the claim while the Stripe request is in flight.
            where: { id: payment.id, stripeTransferId: claimToken, refundAmountPence: amount },
            data: { stripeRefundId: refund.id, stripeRefundStatus: refund.status ?? 'unknown' },
        });
        if (refundRecorded.count !== 1) throw new ConflictException('Refund reconciliation already changed the payment claim.');
        if (refund.status !== 'succeeded') {
            throw new ConflictException(`Refund is ${refund.status || 'unconfirmed'}. Funds remain locked pending reconciliation.`);
        }
        let transferId = originalTransfer;
        if (remaining > 0 && !originalTransfer) {
            if (!payment.settlementTransferId) this.assertSettlementRetryWindow(startedAt);
            const provider = await this.prisma.contractorProfile.findUnique({ where: { id: payment.contractorId }, include: { user: true } });
            const destination = provider?.user.stripeConnectAccountId;
            const charge = await this.chargeForPaymentIntent(stripe, payment.stripePaymentIntentId);
            if (!destination || !charge) throw new ConflictException('Refund succeeded; remaining provider payment requires reconciliation.');
            const transfer = payment.settlementTransferId
                ? await stripe.transfers.retrieve(payment.settlementTransferId)
                : await stripe.transfers.create({
                amount: split.contractorPence, currency: 'gbp', destination,
                source_transaction: charge, transfer_group: `service-job-${jobId}`,
                metadata: { serviceJobId: jobId, servicePaymentId: payment.id, settlement: 'partial-refund' },
            }, { idempotencyKey: `service-job-partial-release-${payment.id}` });
            transferId = transfer.id;
            const transferRecorded = await this.prisma.servicePayment.updateMany({
                // A webhook can finish the claim while the Stripe request is in flight.
                where: { id: payment.id, stripeTransferId: claimToken, refundAmountPence: amount },
                data: { settlementTransferId: transfer.id },
            });
            if (transferRecorded.count !== 1) throw new ConflictException('Refund reconciliation already changed the payment claim.');
        }
        if (originalTransfer) await this.assertRefundTransfer(stripe, payment, originalTransfer, amount!, reversalId);
        await this.prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM service_jobs WHERE id = ${jobId} FOR UPDATE`;
            const finalized = await tx.servicePayment.updateMany({
                where: { id: payment.id, stripeTransferId: claimToken },
                data: {
                    status: remaining > 0 ? ServicePaymentStatus.RELEASED : ServicePaymentStatus.REFUNDED,
                    stripeTransferId: transferId, refundedAt: new Date(),
                    releasedAt: remaining > 0 ? new Date() : payment.releasedAt,
                    contractorPence: split.contractorPence, platformFeePence: split.platformFeePence,
                },
            });
            if (finalized.count !== 1) throw new ConflictException('Refund finalization lost its claim.');
            const closed = await tx.serviceJob.updateMany({
                where: { id: jobId, status: ServiceJobStatus.DISPUTED },
                data: { status: remaining > 0 ? ServiceJobStatus.RELEASED : ServiceJobStatus.CANCELLED,
                    confirmedAt: remaining > 0 ? new Date() : job.confirmedAt,
                    cancelledAt: remaining > 0 ? null : new Date(), cancelReason: dto.note?.trim() || 'Resolved after review' },
            });
            if (closed.count !== 1) throw new ConflictException('Case state changed during settlement.');
        });
        await this.notify(job.customerId, 'SERVICE_JOB_REFUNDED', 'Refund confirmed',
            `${gbp(amount!)} refunded for "${job.title}".`, `/services/jobs/${jobId}`);
        const provider = await this.prisma.contractorProfile.findUnique({ where: { id: payment.contractorId }, select: { userId: true } });
        if (provider) await this.notify(provider.userId, 'SERVICE_JOB_REFUNDED', 'Case resolved',
            `"${job.title}": customer refund ${gbp(amount!)}, provider share ${gbp(split.contractorPence)}.`, `/dashboard/service/jobs/${jobId}`);
        return { success: true, refundId: refund.id, transferId: remaining > 0 ? transferId : undefined };
    }

    private assertSettlementRetryWindow(startedAt: Date) {
        // Stripe v1 may prune idempotency keys after 24h. Never blind-retry an
        // old unresolved financial request; reconcile its external reference first.
        if (Date.now() - new Date(startedAt).getTime() >= 23 * 3_600_000) {
            throw new ConflictException('Settlement requires Stripe reconciliation; its safe retry window has elapsed.');
        }
    }

    async expireOpenJobs(): Promise<number> {
        const now = new Date();
        const stale = await this.prisma.serviceJob.findMany({
            where: { status: ServiceJobStatus.OPEN, expiresAt: { lt: now } },
            select: { id: true, title: true, customerId: true },
        });
        let expired = 0;
        for (const j of stale) {
            const claimed = await this.prisma.$transaction(async (tx) => {
                const jobExpired = await tx.serviceJob.updateMany({
                    where: { id: j.id, status: ServiceJobStatus.OPEN, expiresAt: { lt: now } },
                    data: { status: ServiceJobStatus.EXPIRED },
                });
                if (jobExpired.count !== 1) return false;
                await tx.serviceQuote.updateMany({
                    where: { jobId: j.id, status: ServiceQuoteStatus.ACTIVE },
                    data: { status: ServiceQuoteStatus.EXPIRED },
                });
                return true;
            });
            if (!claimed) continue;
            expired += 1;
            await this.notify(j.customerId, 'SERVICE_JOB_EXPIRED', 'Job expired',
                `"${j.title}" closed after ${JOB_OPEN_DAYS} days without an accepted quote. You can post it again.`, `/services/jobs/${j.id}`);
        }
        return expired;
    }

    async autoConfirmCompleted(): Promise<number> {
        const cutoff = new Date(Date.now() - AUTO_CONFIRM_HOURS * 3_600_000);
        const due = await this.prisma.serviceJob.findMany({
            where: {
                status: ServiceJobStatus.COMPLETED,
                startedAt: { not: null },
                completedAt: { lt: cutoff },
                confirmedAt: null,
            },
            select: { id: true },
        });
        let released = 0;
        for (const j of due) {
            try {
                await this.release(j.id, `auto-confirmed after ${AUTO_CONFIRM_HOURS}h`);
                released += 1;
            } catch (e: any) {
                this.logger.error(`Auto-confirm failed for ${j.id}: ${e?.message}`);
            }
        }
        return released;
    }

    private async release(jobId: string, why: string, adminResolution = false, customer?: { userId: string; customerId: string }) {
        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            include: { payment: {include:{feePolicy:{select:{paymentId:true}}}}, contractor: { include: { user: true } }, customer: true,
                marketplaceBooking: { include: { hold: { include: { quotation: true } } } } },
        });
        if (!job?.payment || !job.contractor) throw new BadRequestException('Nothing to release.');
        const details = job.marketplaceBooking?.hold?.quotation?.details;
        const marked = needsCustomerConfirmation(details, !!job.payment.feePolicy);
        if (marked && (!customer || adminResolution || !providerFeeSandbox(this.config) || !this.payments.isStripeInTestMode()))
            assertQuotationFeeSettlementReady(details,true);
        if (job.payment.externalDisputeId && !['won', 'warning_closed'].includes(job.payment.externalDisputeStatus || '')) throw new ConflictException('Bank dispute requires reconciliation.');
        if (job.payment.status !== ServicePaymentStatus.PAID) throw new BadRequestException('Payment is not in a releasable state.');
        if (job.status !== (adminResolution ? ServiceJobStatus.DISPUTED : ServiceJobStatus.COMPLETED)) {
            throw new BadRequestException('This job is not in a releasable state.');
        }
        if (
            job.status === ServiceJobStatus.COMPLETED &&
            (!job.startedAt || !job.completedAt || job.completedAt < job.startedAt)
        ) {
            throw new ConflictException('Completed job lifecycle timestamps are invalid; payout is blocked.');
        }

        const account = job.contractor.user.stripeConnectAccountId;
        if (!account) throw new BadRequestException('Provider has no Stripe Connect account.');

        // Staff never supply or select this destination. `job.contractor` is
        // the business ContractorProfile resolved when the quote was accepted,
        // so the Connect account below is always owned by that provider business.
        const plan = marked ? await sandboxReleasePlan(this.prisma,this.config,job.payment.id,account) : null;
        if (plan && (await (await this.payments.getStripeClient()).balance.retrieve()).livemode !== false)
            throw new ConflictException('Sandbox settlement requires a test account.');
        if (plan?.price && !job.payment.stripeTransferId) {
            await assertUntransferred(await this.payments.getStripeClient(),plan);
        } else if (plan && !job.payment.stripeTransferId) {
            const review = await this.adminPaymentAllocation(jobId);
            if (review.status !== 'ALLOCATION_ONLY' || review.transferredPence !== 0 ||
                review.remainingPence !== plan.amount || review.refundedPence || review.lostPrincipalPence || review.disputeFeePence)
                throw new ConflictException('Verify the original payment before releasing the supplier share.');
        }
        if (plan && !(await this.payments.refreshConnectAccountReadiness(account)).ready)
            throw new ConflictException('The sandbox supplier is not ready for transfers.');
        const claimToken = plan?.claim ?? `claim:release:${job.payment.id}`;
        if (job.payment.stripeTransferId && job.payment.stripeTransferId !== claimToken) {
            throw new ConflictException('This payment is already being refunded or released.');
        }
        if (!job.payment.stripeTransferId) {
            await this.prisma.$transaction(async tx => {
                const actor = customer ? await this.customerPermissions().job(customer.userId, 'PAY', jobId, tx, customer.customerId) : null;
                if (actor && actor.customerId !== job.customerId) throw new ForbiddenException('Not your job.');
                const locked = await tx.serviceJob.updateMany({
                    where: { id: jobId, status: job.status }, data: { updatedAt: new Date() },
                });
                if (locked.count !== 1) throw new ConflictException('The job was disputed or changed before release.');
                const claimed = await tx.servicePayment.updateMany({
                    where: { id: job.payment!.id, status: ServicePaymentStatus.PAID, stripeTransferId: null, OR: [{ externalDisputeStatus: null }, { externalDisputeStatus: { in: ['won', 'warning_closed'] } }] },
                    data: { stripeTransferId: claimToken, settlementStartedAt: new Date() },
                });
                if (claimed.count !== 1) throw new ConflictException('Payment already has a settlement in progress.');
                if (actor) await this.customerPermissions().audit(tx, actor, 'CUSTOMER_PAYOUT_REQUESTED', jobId);
            });
        } else {
            if (!job.payment.settlementStartedAt) throw new ConflictException('Legacy settlement requires reconciliation.');
            if (!plan && !job.payment.settlementTransferId) this.assertSettlementRetryWindow(job.payment.settlementStartedAt);
            if (customer) await this.prisma.$transaction(async tx => {
                const actor = await this.customerPermissions().job(customer.userId, 'PAY', jobId, tx, job.customerId);
                await this.customerPermissions().audit(tx, actor, 'CUSTOMER_PAYOUT_RETRY_REQUESTED', jobId);
            });
        }

        const stripe = await this.payments.getStripeClient();
        let transfer: { id: string };
        try {
            if (plan && customer) {
                const recheck = async () => {
                    await this.customerPermissions().job(customer.userId,'PAY',jobId,undefined,job.customerId);
                    const current = await sandboxReleasePlan(this.prisma,this.config,job.payment!.id,account);
                    if (current.held !== claimToken || current.claim !== claimToken || current.stored !== plan.stored) throw new ConflictException('Settlement changed.');
                };
                await recheck();
                transfer = await transferSandboxShare(stripe,plan,async () => {
                    if (job.payment!.settlementStartedAt) this.assertSettlementRetryWindow(job.payment!.settlementStartedAt);
                    await recheck();
                });
            } else {
                // Tie the payout to the customer's own charge. Without
                // source_transaction Stripe pays from the platform's *available*
                // balance, and UK card funds stay pending for several days, so a job
                // completed and confirmed quickly would fail with "insufficient
                // available funds". With it, Stripe transfers from this charge as
                // soon as it settles.
                const sourceTransaction = await this.chargeForPaymentIntent(stripe, job.payment.stripePaymentIntentId);
                // Do not silently fall back to the platform's general balance.
                // A paid service job without a verifiable charge must be reviewed
                // rather than funded with money belonging to another transaction.
                if (!sourceTransaction) {
                    throw new BadRequestException('This service payment has no verifiable Stripe charge. Contact CarMazium support before releasing funds.');
                }
                // Authority can change while Stripe charge lookup is in flight. Once an
                // authorised settlement claim exists, reconciliation must retain it even
                // if permission later changes or the remote outcome is uncertain.
                if (customer) await this.customerPermissions().job(customer.userId, 'PAY', jobId, undefined, job.customerId);
                transfer = job.payment.settlementTransferId
                    ? await stripe.transfers.retrieve(job.payment.settlementTransferId)
                    : await stripe.transfers.create(
                    {
                        amount: job.payment.contractorPence,
                        currency: 'gbp',
                        destination: account,
                        source_transaction: sourceTransaction,
                        transfer_group: `service-job-${job.id}`,
                        metadata: { serviceJobId: job.id, servicePaymentId: job.payment.id },
                    },
                    { idempotencyKey: `service-job-release-${job.payment.id}` },
                );
            }
        } catch (e) {
            // Network/5xx failures do not prove rejection. Keep the claim and
            // original idempotency key until the remote outcome is reconciled.
            this.logger.error(`Service settlement ${job.payment.id} needs reconciliation`);
            throw e;
        }

        const transferId = transfer.id;
        if (plan) {
            const saved = await this.prisma.servicePayment.updateMany({where:{id:job.payment.id,status:'PAID',stripeTransferId:claimToken,
                OR:[{settlementTransferId:null},{settlementTransferId:transferId}]},data:{settlementTransferId:transferId}});
            if (saved.count !== 1) throw new ConflictException('Sandbox transfer needs reconciliation.');
        } else await this.prisma.servicePayment.update({ where: { id: job.payment.id }, data: { settlementTransferId: transferId } });
        this.logger.log(`Service job ${jobId}: transferred ${plan?.amount ?? job.payment.contractorPence}p to ${account} (${transferId}) — ${why}`);

        // If this DB finalization fails after Stripe accepted the transfer, the
        // claim token is intentionally retained. A retry calls Stripe with the
        // same idempotency key and then completes this transaction; a refund or
        // dispute cannot claim the same held payment in the meantime.
        await this.prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM service_jobs WHERE id = ${jobId} FOR UPDATE`;
            if (plan) {
                await tx.$queryRaw(Prisma.sql`SELECT id FROM service_payments WHERE id=${job.payment!.id} FOR UPDATE`);
                const current = await sandboxReleasePlan(tx,this.config,job.payment!.id,account);
                if (current.held !== claimToken || current.claim !== claimToken || current.stored !== transferId) throw new ConflictException('Sandbox transfer needs reconciliation.');
            }
            const paymentFinalized = await tx.servicePayment.updateMany({
                where: { id: job.payment!.id, status: ServicePaymentStatus.PAID, stripeTransferId: claimToken },
                data: { status: ServicePaymentStatus.RELEASED, stripeTransferId: transferId, releasedAt: new Date() },
            });
            if (paymentFinalized.count !== 1) {
                throw new ConflictException('Payout finalization lost its payment claim.');
            }

            const jobFinalized = await tx.serviceJob.updateMany({
                where: { id: jobId, status: job.status },
                data: { status: ServiceJobStatus.RELEASED, confirmedAt: job.confirmedAt ?? new Date() },
            });
            if (jobFinalized.count !== 1) {
                throw new ConflictException('Payout finalization lost its job state.');
            }
        });

        // Isolated exercises must never send a real supplier a payout notification.
        if (plan) return { success:true, transferId, transferredPence:plan.amount, testMode:true };
        const c = job.contractor.user;
        await this.notify(c.id, 'SERVICE_PAYOUT_RELEASED', 'Payment released',
            `${gbp(job.payment.contractorPence)} for "${job.title}" was transferred to your Stripe balance. Bank delivery is unconfirmed.`, `/dashboard/service/jobs/${jobId}`);
        this.sendEmail(c.email, c.firstName, `${gbp(job.payment.contractorPence)} released for ${job.title}`,
            `<p>The job is confirmed complete and <strong>${gbp(job.payment.contractorPence)}</strong> has been transferred to your Stripe account.</p>`,
            'View the job', `/dashboard/service/jobs/${jobId}`);
        await this.notify(job.customerId, 'SERVICE_JOB_RELEASED', 'Job complete',
            `"${job.title}" is complete. Payment was released to the provider's Stripe balance. Thanks for using TradeXchange.`, `/services/jobs/${jobId}`);
        return { success: true, transferId };
    }

    /** Reconcile from canonical Stripe objects, never from browser redirects. */
    async reconcileSettlementEvent(type: string, object: any) {
        const stripe = await this.payments.getStripeClient();
        if (type.startsWith('charge.dispute.')) {
            const discovered = await stripe.disputes.retrieve(object.id);
            const intent = typeof discovered.payment_intent === 'string' ? discovered.payment_intent : discovered.payment_intent?.id;
            if (!intent) return;
            if (discovered.id !== object.id) throw new ConflictException('Bank dispute identity could not be verified.');
            const payment = await this.prisma.servicePayment.findUnique({ where: { stripePaymentIntentId: intent } });
            if (!payment) return;
            // Match settlement's job-then-payment lock order. A response obtained
            // before this lock can be stale: retrieve again after earlier writers
            // finish, with a bounded request and no SDK retry while holding the row.
            const changed = await this.prisma.$transaction(async tx => {
                await tx.$queryRaw`SELECT id FROM service_jobs WHERE id = ${payment.jobId} FOR UPDATE`;
                const current = await tx.servicePayment.findUnique({ where: { id: payment.id } });
                const job = await tx.serviceJob.findUnique({ where: { id: payment.jobId } });
                if (!current || !job || current.stripePaymentIntentId !== intent) throw new ConflictException('Bank dispute payment changed; retry reconciliation.');
                const dispute = await stripe.disputes.retrieve(object.id, { timeout: 4000, maxNetworkRetries: 0 });
                const canonicalIntent = typeof dispute.payment_intent === 'string' ? dispute.payment_intent : dispute.payment_intent?.id;
                if (dispute.id !== object.id || canonicalIntent !== intent || !dispute.status) {
                    throw new ConflictException('Bank dispute identity could not be verified.');
                }
                if (current.externalDisputeId === dispute.id && current.externalDisputeStatus === dispute.status) return null;
                await tx.servicePayment.update({ where: { id: payment.id },
                    data: { externalDisputeId: dispute.id, externalDisputeStatus: dispute.status } });
                if (job.status !== ServiceJobStatus.CANCELLED && job.status !== ServiceJobStatus.EXPIRED) {
                    await tx.serviceJob.update({ where: { id: job.id }, data: {
                        status: ServiceJobStatus.DISPUTED,
                        // Bank state has its own payment fields; retain the customer's
                        // explanation instead of replacing the only recorded reason.
                        cancelReason: job.cancelReason && !job.cancelReason.startsWith('Bank payment dispute:')
                            ? job.cancelReason : `Bank payment dispute: ${dispute.status}`,
                    } });
                }
                return dispute.status;
            }, { timeout: 10000 });
            if (changed) await this.notifyAdmins('SERVICE_BANK_DISPUTE', 'Bank payment dispute requires review',
                `Service job ${payment.jobId}: ${changed}. Check Stripe evidence deadlines and provider transfers.`, '/dashboard/admin/services?tab=disputes');
            if (this.config?.get?.('TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST') === 'true' && this.payments.isStripeInTestMode())
                await recordSandboxDisputeReversal(this.prisma,this.config,payment.id,stripe,{disputeId:object.id});
            return;
        }
        const paymentId = object.metadata?.servicePaymentId;
        if (!paymentId) return;
        const payment = await this.prisma.servicePayment.findUnique({ where: { id: paymentId }, include: { contractor: { include: { user: true } } } });
        if (!payment || object.metadata?.serviceJobId !== payment.jobId) return;
        if (type.startsWith('refund.')) {
            if (payment.refundedAt) {
                await this.reconcileFinalizedRefundFailure(stripe, payment.id, payment.jobId, object.id);
                return;
            }
            const refund = await stripe.refunds.retrieve(object.id);
            const intent = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
            if (intent !== payment.stripePaymentIntentId || refund.amount !== payment.refundAmountPence
                || payment.stripeTransferId !== `claim:refund:${payment.id}`) return;
            const recorded = await this.prisma.servicePayment.updateMany({
                where: { id: payment.id, stripeTransferId: `claim:refund:${payment.id}`, refundAmountPence: payment.refundAmountPence },
                data: { stripeRefundId: refund.id, stripeRefundStatus: refund.status ?? 'unknown' },
            });
            if (recorded.count !== 1) {
                // Finalization may have won while canonical retrieval was in flight.
                await this.reconcileFinalizedRefundFailure(stripe, payment.id, payment.jobId, object.id);
                return;
            }
        } else if (type === 'transfer.created' || type === 'transfer.updated') {
            const transfer = await stripe.transfers.retrieve(object.id);
            const destination = typeof transfer.destination === 'string' ? transfer.destination : transfer.destination?.id;
            const partial = transfer.metadata?.settlement === 'partial-refund';
            const expected = partial ? this.split(payment.grossPence - payment.refundAmountPence).contractorPence : payment.contractorPence;
            const claim = `claim:${partial ? 'refund' : 'release'}:${payment.id}`;
            if (payment.stripeTransferId !== claim || transfer.amount !== expected || transfer.currency !== 'gbp'
                || destination !== payment.contractor.user.stripeConnectAccountId || transfer.reversed) return;
            const recorded = await this.prisma.servicePayment.updateMany({
                where: { id: payment.id, stripeTransferId: claim, refundAmountPence: payment.refundAmountPence },
                data: { settlementTransferId: transfer.id },
            });
            if (recorded.count !== 1) return; // A concurrent settlement already finalized this claim.
        } else if (type === 'transfer.reversed') {
            if (payment.refundedAt && this.config?.get?.('NODE_ENV')==='test' && customerCheckoutTest(this.config) &&
                this.payments.isStripeInTestMode() && await confirmedSandboxRefundReplay(this.prisma,this.config,payment.id,object.id,stripe)) return;
            const outcome = await this.reconcileTransferReversal(stripe, payment.id, object.id, payment.stripeRefundId);
            if (outcome === 'review') {
                await this.notifyAdmins('SERVICE_TRANSFER_REVERSED', 'Provider transfer reversed',
                    `Review Stripe reconciliation for service job ${payment.jobId}.`, '/dashboard/admin/services?tab=disputes');
            }
            if (outcome === 'review' && this.config?.get?.('TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST') === 'true' && this.payments.isStripeInTestMode())
                await recordSandboxDisputeReversal(this.prisma,this.config,payment.id,stripe,{transferId:object.id});
            if (outcome !== 'reconcile') return;
        }
        await this.reconcileHeldSettlement(payment.id);
    }

    private assertRefundReviewClear(payment: { refundedAt?: Date | null; stripeRefundStatus?: string | null }) {
        if (payment.refundedAt && ['failed', 'canceled'].includes(payment.stripeRefundStatus || ''))
            throw new ConflictException('The recorded refund failed and requires manual Stripe reconciliation before any resolution.');
    }

    /** A refund can fail after a successful settlement. Preserve the historical allocation:
     * no new refund, transfer or reversal is safe until an administrator reconciles it. */
    private async reconcileFinalizedRefundFailure(stripe: any, paymentId: string, jobId: string, refundId: string) {
        const review = await this.prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM service_jobs WHERE id = ${jobId} FOR UPDATE`;
            await tx.$queryRaw`SELECT id FROM service_payments WHERE id = ${paymentId} FOR UPDATE`;
            const payment = await tx.servicePayment.findUnique({ where: { id: paymentId } });
            if (!payment || payment.jobId !== jobId || !payment.refundedAt
                || !payment.stripePaymentIntentId
                || payment.stripeTransferId?.startsWith('claim:')
                || !Number.isSafeInteger(payment.refundAmountPence) || payment.refundAmountPence <= 0
                || payment.refundAmountPence > payment.grossPence) return null;
            const id = (value: any) => typeof value === 'string' ? value : value?.id;
            // A later refund changes the latest Stripe ID and cumulative total.
            // Match a historical event to its own approval and incremental amount.
            let expected=payment.refundAmountPence;
            let operation:string|undefined;
            if (this.config?.get?.('TRADEXCHANGE_CUSTOMER_CHARGE_PREVIEW_ENABLED')==='true' &&
                customerCheckoutTest(this.config) && this.payments.isStripeInTestMode()) {
                const policy=await tx.servicePaymentFeePolicy.findUnique({where:{paymentId}});
                if (policy?.allocationVersion===CUSTOMER_CHARGE_POLICY && policy.testMode) {
                    await assertSandboxDatabase(tx,this.config);
                    const rows=await tx.$queryRaw<Array<{id:string;ref:string;prior:number}>>(Prisma.sql`
                        SELECT id,"externalReference" AS ref,0 AS prior FROM service_settlement_operations
                        WHERE "paymentId"=${paymentId} AND "jobId"=${jobId} AND status='SUCCEEDED'
                        UNION ALL SELECT id,"externalReference","priorPence" FROM service_followup_refunds
                        WHERE "paymentId"=${paymentId} AND "jobId"=${jobId} AND status='SUCCEEDED'
                        ORDER BY prior`);
                    const index=rows.findIndex(row=>row.ref===refundId);
                    if (index<0 || rows[rows.length-1].ref!==payment.stripeRefundId) return null;
                    operation=rows[index].id;
                    expected=(rows[index+1]?.prior ?? expected)-rows[index].prior;
                    if (expected<=0) return null;
                }
            }
            if (!operation && payment.stripeRefundId!==refundId) return null;
            // Every read uses the configured platform client, without a connected-account override.
            // Refund has no livemode field; its canonical intent and charge supply the receipt/mode binding.
            const refund = await stripe.refunds.retrieve(refundId, { timeout: 4000, maxNetworkRetries: 0 });
            if (refund.id !== refundId || refund.currency !== 'gbp'
                || refund.amount !== expected || (operation && refund.metadata?.refundOperation!==operation) || id(refund.payment_intent) !== payment.stripePaymentIntentId
                || refund.metadata?.serviceJobId !== jobId || refund.metadata?.servicePaymentId !== paymentId
                || typeof id(refund.charge) !== 'string' || !id(refund.charge)) return null;
            const [intent, charge] = await Promise.all([
                stripe.paymentIntents.retrieve(payment.stripePaymentIntentId, { timeout: 4000, maxNetworkRetries: 0 }),
                stripe.charges.retrieve(id(refund.charge), { timeout: 4000, maxNetworkRetries: 0 }),
            ]);
            const receiptMode = payment.stripeCheckoutSessionId?.startsWith('cs_test_') ? false
                : payment.stripeCheckoutSessionId?.startsWith('cs_live_') ? true : undefined;
            if (intent.id !== payment.stripePaymentIntentId || intent.status !== 'succeeded' || intent.currency !== 'gbp'
                || intent.amount !== payment.grossPence || intent.amount_received !== payment.grossPence
                || id(intent.latest_charge) !== charge.id || charge.id !== id(refund.charge)
                || id(charge.payment_intent) !== payment.stripePaymentIntentId || charge.currency !== 'gbp'
                || charge.amount !== payment.grossPence || charge.amount_captured !== payment.grossPence
                || charge.paid !== true || charge.status !== 'succeeded'
                || typeof intent.livemode !== 'boolean' || typeof charge.livemode !== 'boolean'
                || intent.livemode !== charge.livemode || (receiptMode !== undefined && intent.livemode !== receiptMode)) return null;
            const reviewId = 'service-refund-failed:' + paymentId + ':' + refundId;
            if (refund.status !== 'failed') {
                if (payment.stripeRefundStatus !== 'failed' || !['pending', 'requires_action', 'succeeded', 'canceled'].includes(refund.status)) return null;
                const existingReview = await tx.$queryRaw<Array<{ id: string }>>`
                    SELECT id FROM service_case_entries WHERE id = ${reviewId} AND scope = 'DISPUTE' AND "entityId" = ${jobId} AND kind = 'NOTE'
                `;
                if (existingReview.length !== 1) return null;
            }
            if (payment.stripeRefundStatus !== 'failed') await tx.servicePayment.update({
                where: { id: paymentId }, data: { stripeRefundStatus: 'failed' },
            });
            const note = gbp(expected) + ' recorded refund failed at Stripe. Historical settlement amounts are retained. Manual reconciliation is required; do not issue another refund blindly.';
            await tx.$executeRaw`
                INSERT INTO service_case_entries ("id", "scope", "entityId", "kind", "label", "note")
                VALUES (${reviewId}, 'DISPUTE', ${jobId}, 'NOTE', 'Refund failed — review required', ${note})
                ON CONFLICT ("id") DO NOTHING
            `;
            return { reviewId, note };
        }, { timeout: 12000 });
        // Retry notification persistence even when the failure was already recorded. The existing
        // notification key prevents duplicate rows/delivery; persistence errors must retry the webhook.
        if (review) await this.notifyAdmins('SERVICE_REFUND_FAILED', 'Refund failed — review required',
            review.note, '/dashboard/admin/services/jobs/' + jobId, review.reviewId, jobId);
        // A later non-failed observation never erases this review/history or authorizes new money.
    }

    private matchRefundTransfer(payment: any, transfer: any, destination: string | null | undefined, reversalId?: string | null) {
        const id = (value: any) => typeof value === 'string' ? value : value?.id;
        const metadataMatches = (value: any) => value?.metadata?.servicePaymentId === payment.id && value.metadata.serviceJobId === payment.jobId;
        const original = this.split(payment.grossPence);
        const remaining = this.split(payment.grossPence - payment.refundAmountPence);
        const expected = original.contractorPence - remaining.contractorPence;
        const reversals = transfer?.reversals?.data;
        const reversal = Array.isArray(reversals) && reversals.length === 1 ? reversals[0] : null;
        const source = id(transfer?.source_transaction);
        return Number.isSafeInteger(payment.refundAmountPence) && payment.refundAmountPence > 0
            && payment.refundAmountPence <= payment.grossPence && expected > 0
            && transfer?.id === payment.originalTransferId && transfer.amount === original.contractorPence
            && transfer.currency === 'gbp' && !!destination && id(transfer.destination) === destination
            && transfer.transfer_group === 'service-job-' + payment.jobId && metadataMatches(transfer)
            && typeof source === 'string' && source.startsWith('ch_')
            && transfer.amount_reversed === expected && transfer.reversed === (expected === transfer.amount)
            && transfer.reversals?.has_more === false && reversal && metadataMatches(reversal)
            && (!reversalId || reversal.id === reversalId)
            && reversal.amount === expected && reversal.currency === 'gbp' && id(reversal.transfer) === transfer.id ? reversal : null;
    }

    /** A held claim must not spend or finalize after an additional external reversal.
     * Recheck before the refund request and again before database finalization. */
    private async assertRefundTransfer(stripe: any, payment: any, originalTransferId: string, amount: number, reversalId: string | null) {
        const provider = await this.prisma.contractorProfile.findUnique({ where: { id: payment.contractorId }, include: { user: true } });
        const [transfer, intent] = await Promise.all([
            stripe.transfers.retrieve(originalTransferId, { timeout: 4000, maxNetworkRetries: 0 }),
            stripe.paymentIntents.retrieve(payment.stripePaymentIntentId, { timeout: 4000, maxNetworkRetries: 0 }),
        ]);
        const id = (value: any) => typeof value === 'string' ? value : value?.id;
        const matched = reversalId && this.matchRefundTransfer({ ...payment, originalTransferId, refundAmountPence: amount }, transfer,
            provider?.user.stripeConnectAccountId, reversalId);
        if (!matched || intent?.id !== payment.stripePaymentIntentId || id(intent.latest_charge) !== id(transfer.source_transaction)
            || intent.status !== 'succeeded' || intent.currency !== 'gbp' || intent.amount_received !== payment.grossPence
            || typeof intent.livemode !== 'boolean' || intent.livemode !== transfer.livemode) {
            throw new ConflictException('Provider transfer does not match the approved refund; retain the claim for manual Stripe reconciliation.');
        }
    }

    /** Replays of an already settled refund are harmless only when every canonical
     * money reference still agrees. Unknown/additional reversals retain manual review. */
    private async reconcileTransferReversal(stripe: any, paymentId: string, transferId: string, observedRefund?: string|null) {
        const discovered = await this.prisma.servicePayment.findUnique({ where: { id: paymentId }, select: { jobId: true } });
        if (!discovered) return 'ignored';
        return this.prisma.$transaction(async tx => {
            // Match claim acquisition and finalization: job, then payment.
            await tx.$queryRaw`SELECT id FROM service_jobs WHERE id = ${discovered.jobId} FOR UPDATE`;
            await tx.$queryRaw`SELECT id FROM service_payments WHERE id = ${paymentId} FOR UPDATE`;
            const current = await tx.servicePayment.findUnique({ where: { id: paymentId }, include: { job: true, contractor: { include: { user: true } } } });
            if (!current || current.jobId !== discovered.jobId) return 'ignored';
            // An approved reversal can arrive before the matching refund. The
            // operation owns reconciliation and verifies every movement before
            // closure. Reopening the job here would strand that approval.
            if (this.config?.get?.('NODE_ENV')==='test' && customerCheckoutTest(this.config) && this.payments.isStripeInTestMode() &&
                current.settlementTransferId===transferId) {
                const policy=await tx.servicePaymentFeePolicy.findUnique({where:{paymentId}});
                if (policy?.testMode && policy.allocationVersion===CUSTOMER_CHARGE_POLICY) {
                    await assertSandboxDatabase(tx,this.config);
                    if (current.stripeRefundId!==observedRefund)
                        throw new ConflictException('Refund history changed. Retry this reversal notification.');
                    const pending=await tx.$queryRaw<{id:string}[]>(Prisma.sql`
                        SELECT id FROM ${refundHistory(this.config)} s WHERE "paymentId"=${paymentId}
                        AND "jobId"=${current.jobId} AND status IN ('STARTED','REQUIRES_RECONCILIATION')
                        AND "externalReference" LIKE 'qa-refund-v1:%' LIMIT 1`);
                    if (pending.length) return 'ignored';
                }
            }
            const transfer = await stripe.transfers.retrieve(transferId, { timeout: 4000, maxNetworkRetries: 0 });
            if (transfer.id !== transferId || ![current.originalTransferId, current.stripeTransferId, current.settlementTransferId].includes(transfer.id)) return 'ignored';
            const id = (value: any) => typeof value === 'string' ? value : value?.id;
            const metadataMatches = (value: any) => value?.metadata?.servicePaymentId === current.id && value.metadata.serviceJobId === current.jobId;
            const remaining = this.split(current.grossPence - current.refundAmountPence);
            const original = this.split(current.grossPence);
            const reversal = this.matchRefundTransfer(current, transfer, current.contractor.user.stripeConnectAccountId, current.stripeReversalId);
            const source = id(transfer.source_transaction);
            const validTransfer = !!reversal;
            const claim = 'claim:refund:' + current.id;
            if (validTransfer && current.stripeTransferId === claim && current.contractorPence === original.contractorPence) {
                const intent = await stripe.paymentIntents.retrieve(current.stripePaymentIntentId, { timeout: 4000, maxNetworkRetries: 0 });
                if (intent.id === current.stripePaymentIntentId && id(intent.latest_charge) === source
                    && intent.status === 'succeeded' && intent.currency === 'gbp' && intent.amount_received === current.grossPence
                    && typeof intent.livemode === 'boolean' && intent.livemode === transfer.livemode) {
                    await tx.servicePayment.update({ where: { id: current.id }, data: { stripeReversalId: reversal.id } });
                    return 'reconcile';
                }
            }
            const finalized = current.stripeTransferId === current.originalTransferId && !!current.refundedAt
                && ['succeeded', 'failed'].includes(current.stripeRefundStatus || '') && !!current.stripeRefundId && !!current.stripePaymentIntentId
                && current.status === (current.refundAmountPence === current.grossPence ? ServicePaymentStatus.REFUNDED : ServicePaymentStatus.RELEASED)
                && current.contractorPence === remaining.contractorPence && current.platformFeePence === remaining.platformFeePence;
            if (validTransfer && finalized && reversal.id === current.stripeReversalId) {
                const [refund, intent] = await Promise.all([
                    stripe.refunds.retrieve(current.stripeRefundId, { timeout: 4000, maxNetworkRetries: 0 }),
                    stripe.paymentIntents.retrieve(current.stripePaymentIntentId, { timeout: 4000, maxNetworkRetries: 0 }),
                ]);
                if (refund.id === current.stripeRefundId && refund.status === current.stripeRefundStatus && refund.currency === 'gbp'
                    && refund.amount === current.refundAmountPence && metadataMatches(refund)
                    && id(refund.payment_intent) === current.stripePaymentIntentId && id(refund.charge) === source
                    && intent.id === current.stripePaymentIntentId && id(intent.latest_charge) === source
                    && intent.status === 'succeeded' && intent.currency === 'gbp' && intent.amount_received === current.grossPence
                    && typeof intent.livemode === 'boolean' && intent.livemode === transfer.livemode) return 'ignored';
            }
            await tx.serviceJob.updateMany({ where: { id: current.jobId, status: { notIn: [ServiceJobStatus.CANCELLED, ServiceJobStatus.EXPIRED] } },
                data: { status: ServiceJobStatus.DISPUTED, cancelReason: current.job.cancelReason || 'Provider transfer reversed; reconcile the Stripe settlement before resolving.' } });
            return 'review';
        }, { timeout: 12000 });
    }

    private async reconcileHeldSettlement(paymentId: string) {
        const payment = await this.prisma.servicePayment.findUnique({ where: { id: paymentId }, include: { job: true } });
        if (!payment?.stripeTransferId?.startsWith('claim:')) return;
        try {
            if (payment.stripeTransferId === `claim:refund:${payment.id}`) {
                await this.adminResolveDispute('reconciliation', payment.jobId, {
                    outcome: payment.refundAmountPence === payment.grossPence ? 'REFUND' : 'PARTIAL_REFUND',
                    refundAmountPence: payment.refundAmountPence, note: payment.job.cancelReason || 'Reconciled settlement',
                });
            } else if (payment.stripeTransferId === `claim:release:${payment.id}`) {
                await this.release(payment.jobId, 'reconciled settlement', payment.job.status === ServiceJobStatus.DISPUTED);
            }
        } catch (error: any) {
            this.logger.warn(`Settlement ${payment.id} remains held: ${error?.message}`);
        }
    }


    /** Read-only Stripe evidence collection; no settlement or refund action. */
    // This projection is private to the accepting supplier owner. Never return the
    // administrator review object, payment references or receipt notes to clients.
    async supplierStatement(userId: string, contractorId: string, jobId: string) {
        if (!providerFeeSandbox(this.config) || !this.payments.isStripeInTestMode()) return undefined;
        const owned = () => this.prisma.servicePayment.findFirst({
            where: { jobId, contractorId, feePolicy: { isNot: null }, job: { contractorId },
                contractor: { deletedAt: null, user: { id: userId, deletedAt: null } } },
            select: { id: true },
        });
        const payment = await owned();
        if (!payment) return undefined;
        const pending = { status: 'REVIEW' as const };
        try {
            const customerRows = await customerSettlementRows(this.prisma,this.config,payment.id,await this.payments.getStripeClient());
            if (customerRows) {
                if ((await owned())?.id !== payment.id) return undefined;
                return {status:'VERIFIED' as const,checkedAt:new Date().toISOString(),rows:customerRows};
            }
            const { c } = await assertSandboxPayment(this.prisma, this.config, payment.id);
            if (c.acceptance.actorUserId !== userId) return undefined;
            const stripe = await this.payments.getStripeClient();
            if ((await stripe.balance.retrieve({}, { timeout: 5000, maxNetworkRetries: 0 })).livemode !== false) return pending;
            const review = await reviewPaymentAdjustments(this.prisma, jobId, true, async () => stripe);
            if (review.status !== 'ALLOCATION_ONLY') return pending;
            // This sandbox path only releases the original full net share. An
            // unexpected transfer amount cannot establish a supplier debt.
            const originalNet = review.grossPence - review.originalCommissionPence - review.processingFeePence;
            if (review.transferredPence && review.transferredPence !== originalNet) return pending;
            if ((await owned())?.id !== payment.id) return undefined;
            const rows: [string, number][] = [
                ['Customer payment', review.grossPence],
                ['Refunded', -review.refundedPence],
                ['Lost chargebacks', -review.lostPrincipalPence],
                ['Commission after credits', -review.commissionPence],
                ['Processing fee retained', -review.retainedProcessingFeePence],
                ['Dispute fees retained', -review.disputeFeePence],
                ['Net supplier share', review.supplierNetBeforeTransfersPence],
                ['Transferred to Stripe balance', -review.transferredPence],
                ['Transfers reversed', review.reversedPence],
                ['Repayments received', review.recoveredPence],
            ];
            const remaining = review.remainingPence;
            rows.push([remaining < 0 ? 'Supplier shortfall for review' : remaining > 0 ? 'Untransferred balance for review' : 'Remaining balance', remaining]);
            return { status: 'VERIFIED' as const, checkedAt: new Date().toISOString(),
                rows: rows.map(([label, pence]) => ({ label, pence: pence || 0 })) };
        } catch {
            // Missing or conflicting financial evidence must never become a zero balance.
            return pending;
        }
    }

    async pendingRefundCases(after?:string) {
        const empty={items:[],next:null};
        if (!customerCheckoutTest(this.config) || !this.payments.isStripeInTestMode()) return empty;
        await assertSandboxDatabase(this.prisma,this.config);
        if (after!==undefined && !/^[a-zA-Z0-9_-]{1,128}$/.test(after))
            throw new BadRequestException('Invalid case cursor.');
        const cursor=after ? Prisma.sql`AND (s."createdAt",s.id) > (
            SELECT "createdAt",id FROM ${refundHistory(this.config)} cursor_row WHERE id=${after})` : Prisma.empty;
        const rows=await this.prisma.$queryRaw<Array<{
            id:string;jobId:string;title:string;status:string;createdAt:Date;updatedAt:Date;
            attemptCount:number;note:string|null;error:string|null;
        }>>(Prisma.sql`
            SELECT s.id,s."jobId",j.title,s.status,s."createdAt",s."updatedAt",s."attemptCount",s.note,s.error
            FROM ${refundHistory(this.config)} s
            JOIN service_payments p ON p.id=s."paymentId" AND p."jobId"=s."jobId"
            JOIN service_jobs j ON j.id=s."jobId"
            JOIN service_payment_fee_policies f ON f."paymentId"=p.id
            WHERE f."testMode"=true AND f."allocationVersion"=${CUSTOMER_CHARGE_POLICY}
              AND s.status IN ('STARTED','REQUIRES_RECONCILIATION')
              AND s."externalReference" LIKE 'qa-refund-v1:%' ${cursor}
            ORDER BY s."createdAt",s.id LIMIT 21`);
        const items=rows.slice(0,20).map(row=>({...row,
            writeDeadline:refundExecutionEnabled(this.config) ? refundWriteDeadline(row.createdAt).toISOString() : null}));
        return {items,next:rows.length>20 ? items[19].id : null};
    }

    async refundCustomerChargeSandbox(jobId:string,adminId:string,body:unknown) {
        if (!customerCheckoutTest(this.config) || !this.payments.isStripeInTestMode())
            throw new ForbiddenException('Sandbox refunds are disabled.');
        return executeSandboxCustomerRefund(this.prisma,this.config,await this.payments.getStripeClient(),jobId,adminId,body,
            async destination=>{
                const account=await this.payments.refreshConnectAccountReadiness(destination);
                return account.ready && account.accountId===destination;
            });
    }

    // Display only. Keep the existing settlement and receipt authorisation paths separate.
    async adminPayoutMatch(jobId: string, body: unknown) {
        if (this.config.get('TRADEXCHANGE_PAYOUT_MATCH_ENABLED') !== 'true') throw new NotFoundException();
        return matchConnectPayout(this.prisma, await this.payments.getStripeClient(),
            this.config.get<string>('STRIPE_SECRET_KEY'), jobId, body);
    }

    async adminPaymentDisplay(jobId: string, amount?: string) {
        if (amount !== undefined && (typeof amount !== 'string' || !/^[1-9][0-9]{0,9}$/.test(amount)))
            throw new BadRequestException('Enter a positive whole number of pence.');
        if (customerCheckoutTest(this.config) && this.payments.isStripeInTestMode()) {
            const payment = await this.prisma.servicePayment.findUnique({where:{jobId},
                select:{id:true,feePolicy:{select:{allocationVersion:true}}}});
            if (payment?.feePolicy?.allocationVersion === CUSTOMER_CHARGE_POLICY) {
                const pending = {status:'REVIEW_REQUIRED' as const,reason:'CUSTOMER_CHARGE_REVIEW_REQUIRED'};
                try {
                    return await customerSettlementReview(this.prisma,this.config,payment.id,
                        await this.payments.getStripeClient(),amount === undefined ? undefined : Number(amount),true) ?? pending;
                } catch { return pending; }
            }
        }
        if (amount !== undefined) throw new BadRequestException('Refund calculation is unavailable for this payment.');
        return this.adminPaymentAllocation(jobId);
    }

    async adminPaymentAllocation(jobId: string) {
        return reviewPaymentAdjustments(this.prisma, jobId, this.payments.isStripeInTestMode(), () => this.payments.getStripeClient());
    }

    commissionPreviews(jobId: string) {
        return commissionPreviews(this.prisma, jobId, this.payments.isStripeInTestMode());
    }

    prepareCommissionPreviews(jobId: string, actorId: string, body: unknown) {
        return prepareCommissionPreviews(this.prisma, jobId, this.payments.isStripeInTestMode(),
            () => this.payments.getStripeClient(), actorId, body);
    }

    adminSupplierReceipts(jobId: string) {
        return supplierReceipts(this.prisma, jobId, this.payments.isStripeInTestMode());
    }

    recordSupplierReceipt(jobId: string, actorId: string, body: unknown) {
        return recordSupplierReceipt(this.prisma, jobId, this.payments.isStripeInTestMode(),
            () => this.payments.getStripeClient(), actorId, body, this.config);
    }

    private async captureProviderProcessingFee(paymentId: string) {
        const stripe = await this.payments.getStripeClient();
        const reader = {
            checkout: { sessions: { retrieve: (id: string) => stripe.checkout.sessions.retrieve(id, {}, { timeout: 4000, maxNetworkRetries: 0 }) } },
            paymentIntents: { retrieve: (id: string, params: { expand: string[] }) => stripe.paymentIntents.retrieve(id, params, { timeout: 4000, maxNetworkRetries: 0 }) },
        };
        return reconcileServicePaymentFeeEvidence(this.prisma, reader, paymentId, this.payments.isStripeInTestMode());
    }

    /** Bounded keyset sweep retries asynchronous fees without starving later records.
     * A restart may repeat reads; immutable writes and job/payment locks make repeats safe.
     * No new-booking activation flag gates already accepted accounting obligations.
     */
    async reconcileProviderProcessingFees() {
        if (this.feeReconciliationRunning) return { skipped: true, inspected: 0, verified: 0, pending: 0, review: 0 };
        this.feeReconciliationRunning = true;
        const result = { skipped: false, inspected: 0, verified: 0, pending: 0, review: 0 };
        try {
            const rows = await this.prisma.servicePayment.findMany({
                where: { status: { in: ['PAID', 'RELEASED', 'REFUNDED'] },
                    ...(this.feeReconciliationCursor ? { id: { gt: this.feeReconciliationCursor } } : {}),
                    feePolicy: { is: { evidence: { is: null }, approvedFeeSource: 'STANDARD_CARD_BALANCE_TRANSACTION',
                        testMode: this.payments.isStripeInTestMode() } } },
                orderBy: { id: 'asc' }, take: 25, select: { id: true },
            });
            if (!rows.length) { this.feeReconciliationCursor = null; return result; }
            for (const row of rows) {
                this.feeReconciliationCursor = row.id; result.inspected++;
                try {
                    const evidence = await this.captureProviderProcessingFee(row.id);
                    if (evidence.status === 'VERIFIED') result.verified++;
                    else if (evidence.status === 'PENDING') result.pending++;
                    else result.review++;
                } catch {
                    result.review++;
                    this.logger.warn('Provider processing-fee evidence remains unresolved; no settlement was performed.');
                }
            }
            return result;
        } finally { this.feeReconciliationRunning = false; }
    }

    private reversalCursor: string | null = null;
    private reversalScanRunning = false;

    // A balance credit may become available after the last webhook. Poll a bounded
    // page and wrap so permanently unresolved entries cannot starve later ones.
    async reconcileSandboxDisputeReversals() {
        if (this.reversalScanRunning || !customerCheckoutTest(this.config) ||
            this.config.get('TRADEXCHANGE_CUSTOMER_CHARGE_RELEASE_TEST') !== 'true' ||
            !this.payments.isStripeInTestMode()) return;
        this.reversalScanRunning = true;
        try {
            await assertSandboxDatabase(this.prisma,this.config);
            const rows = await this.prisma.servicePayment.findMany({
                where: {
                    ...(this.reversalCursor ? {id:{gt:this.reversalCursor}} : {}),
                    status:'RELEASED', externalDisputeStatus:{in:['lost','won']}, externalDisputeId:{not:null},
                    settlementTransferId:{not:null}, stripeReversalId:null, refundAmountPence:0,
                    feePolicy:{is:{testMode:true,allocationVersion:CUSTOMER_CHARGE_POLICY}},
                },
                select:{id:true,externalDisputeId:true},orderBy:{id:'asc'},take:10,
            });
            if (!rows.length) { this.reversalCursor = null; return; }
            const stripe = await this.payments.getStripeClient();
            for (const row of rows) {
                this.reversalCursor = row.id;
                if (!row.externalDisputeId) continue;
                try {
                    await recordSandboxDisputeReversal(this.prisma,this.config,row.id,stripe,{disputeId:row.externalDisputeId});
                } catch {
                    this.logger.warn('Sandbox reversal evidence remains unresolved. The next scan will retry.');
                }
            }
            if (rows.length < 10) this.reversalCursor = null;
        } finally { this.reversalScanRunning = false; }
    }

    async reconcileHeldSettlements() {
        const payments = await this.prisma.servicePayment.findMany({
            where: { stripeTransferId: { startsWith: 'claim:', not: { startsWith: 'claim:qa-return:' } } }, take: 100, orderBy: { updatedAt: 'asc' },
        });
        for (const payment of payments) await this.reconcileHeldSettlement(payment.id);
        return payments.length;
    }

    /** The charge behind a paid PaymentIntent, used as the payout's funding source. */
    private async chargeForPaymentIntent(stripe: any, paymentIntentId: string | null | undefined): Promise<string | null> {
        if (!paymentIntentId || typeof stripe?.paymentIntents?.retrieve !== 'function') return null;
        const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
        const charge = intent?.latest_charge;
        if (typeof charge === 'string') return charge;
        return typeof charge?.id === 'string' ? charge.id : null;
    }

    private customerPermissions() { return new ServiceCustomerPermissionsService(this.prisma, this.config); }

    /** Customer and provider are separate authorities; a failed customer grant never creates provider rights. */
    private async customerActorForJob(userId: string, customerId: string, jobId: string, action: CustomerAction = 'BOOK'): Promise<ServiceCustomerActor | null> {
        try { return await this.customerPermissions().job(userId, action, jobId, undefined, customerId); }
        catch (error) { if (error instanceof ForbiddenException) return null; throw error; }
    }

    private async ownJob(customerId: string, jobId: string, include?: Prisma.ServiceJobInclude) {
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: include as any });
        if (!job) throw new NotFoundException('Job not found');
        if ((job as any).customerId !== customerId) throw new ForbiddenException('Not your job');
        return job as any;
    }

    private async assignedJob(contractorProfileId: string, jobId: string) {
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: {
            customer: true,
            payment: { select: { feePolicy: { select: { paymentId: true } } } },
            marketplaceBooking: { select: { completionPolicyVersion: true, hold: { select: { quotation: { select: { details: true } } } } } },
        } });
        if (!job) throw new NotFoundException('Job not found');
        if (job.contractorId !== contractorProfileId) throw new ForbiddenException('This job is not assigned to you.');
        return job;
    }

    private contactUnlocked(status?: ServicePaymentStatus | null): boolean {
        return status === ServicePaymentStatus.PAID
            || status === ServicePaymentStatus.RELEASED
            || status === ServicePaymentStatus.REFUNDED;
    }

    private contractorPublicView(contractor: any) {
        if (!contractor) return contractor;
        return {
            id: contractor.id,
            businessName: contractor.businessName,
            rating: contractor.rating,
            totalReviews: contractor.totalReviews,
            serviceArea: contractor.serviceArea,
            user: contractor.user ? { firstName: contractor.user.firstName } : null,
        };
    }

    private redact<T extends Record<string, any>>(job: T, full: boolean): T {
        if (full) return job;
        const { customer, ...rest } = job;
        return {
            ...rest,
            customer: customer ? { id: customer.id, firstName: customer.firstName } : null,
            pickupAddress: null,
            deliveryAddress: null,
            serviceAddress: null,
        } as unknown as T;
    }

    private label(t: ServiceType): string {
        return { DELIVERY: 'Delivery & Recovery', INSPECTION: 'Vehicle Inspections', FINANCE: 'Vehicle Finance', WARRANTY: 'Warranty' }[t];
    }

    private async notify(userId: string, type: string, title: string, message: string, link: string,
        data?: Record<string, unknown>) {
        try {
            await this.notifications.create({ userId, type, title, message, link,
                entityType: 'SERVICE_JOB', ...(data ? { data } : {}) } as any);
        } catch (e: any) {
            this.logger.warn(`Notification ${type} to ${userId} failed: ${e?.message}`);
        }
    }

    private async notifyAdmins(type: string, title: string, message: string, link: string,
        deduplicationKey?: string, entityId?: string) {
        const admins = await this.prisma.user.findMany({ where: { role: UserRole.ADMIN, deletedAt: null }, select: { id: true } });
        for (const a of admins) {
            if (deduplicationKey) await this.notifications.create({ userId: a.id, type, title, message, link,
                entityType: 'SERVICE_JOB', entityId } as any, deduplicationKey + ':' + a.id);
            else await this.notify(a.id, type, title, message, link);
        }
    }

    private sendEmail(to: string, firstName: string | null, subject: string, bodyHtml: string, ctaLabel: string, ctaPath: string) {
        const name = firstName || 'there';
        const url = `${this.frontendUrl()}${ctaPath}`;
        this.email.sendBrandedEmail({
            to,
            subject,
            bodyHtml: `
                <h1 style="margin:0 0 12px;font-family:'Poppins','Segoe UI',sans-serif;font-size:24px;font-weight:800;color:#ffffff;letter-spacing:-0.02em;">${escapeHtml(subject)}</h1>
                <p style="margin:0 0 16px;color:#cbd5e1;font-size:15px;line-height:1.6;">Hi ${escapeHtml(name)},</p>
                <div style="color:#cbd5e1;font-size:15px;line-height:1.6;">${bodyHtml}</div>
                <div style="text-align:center;margin:28px 0 8px;">
                    <a href="${url}" style="background:#ed1c24;color:#fff;padding:13px 28px;border-radius:10px;text-decoration:none;font-weight:700;font-size:14px;display:inline-block;">${escapeHtml(ctaLabel)}</a>
                </div>`,
        } as any).catch((e: any) => this.logger.warn(`Email "${subject}" to ${to} failed: ${e?.message}`));
    }
}

function normPostcode(pc?: string | null): string | null {
    if (!pc) return null;
    return pc.toUpperCase().replace(/\s+/g, ' ').trim() || null;
}

function gbp(pence: number): string {
    return `£${(pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
