import { capabilityVerificationIsCurrent, verifiedCapabilityWhere } from '../services/capability-verification';
import {
    BadRequestException,
    ForbiddenException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import {
    DeliveryStatus,
    ServiceJobStatus,
    ServicePaymentStatus,
    Prisma,
    ServiceType,
    UserRole,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProfileReviewDto } from './dto/create-profile-review.dto';
import { computeReliabilityScore, loadResponseStats } from '../sellers/seller-reputation';

const SERVICE_LABELS: Partial<Record<ServiceType, string>> = {
    [ServiceType.DELIVERY]: 'Delivery & Recovery',
    [ServiceType.INSPECTION]: 'Vehicle Inspection',
    [ServiceType.FINANCE]: 'Vehicle Finance',
    [ServiceType.WARRANTY]: 'Vehicle Warranty',
};

@Injectable()
export class ProfilesService {
    constructor(private readonly prisma: PrismaService) { }

    private async ensureReviewProfile(userId: string) {
        return this.prisma.sellerProfile.upsert({
            where: { userId },
            update: {},
            create: { userId },
        });
    }

    private buildBadges(user: any) {
        const badges: Array<{ key: string; label: string; verified: boolean }> = [];
        const seen = new Set<string>();
        const add = (key: string, label: string, verified = true) => {
            if (seen.has(key)) return;
            seen.add(key);
            badges.push({ key, label, verified });
        };

        // DealerProfile is also the reusable Partner business record. Its mere
        // existence must not claim the Vehicle Dealer add-on. The Partner
        // dashboard considers that service active only after dealer/KYC
        // verification, so the public badge follows that same authoritative
        // state rather than a user-editable business field.
        if (user.dealerProfile?.isVerified) {
            add('vehicle-dealer', 'Vehicle Dealer', true);
        }

        for (const capability of user.contractorProfile?.capabilities ?? []) {
            if (!capabilityVerificationIsCurrent(capability)) continue;
            const label = SERVICE_LABELS[capability.serviceType as ServiceType];
            if (label) add(`service-${String(capability.serviceType).toLowerCase()}`, label, true);
        }

        if (user.role === UserRole.FINANCE_PARTNER && user.financePartnerProfile) {
            add('vehicle-finance', 'Vehicle Finance', !!user.financePartnerProfile.isActive);
        }
        if (user.role === UserRole.INSURANCE_PARTNER && user.insurancePartnerProfile) {
            add('vehicle-insurance', 'Vehicle Insurance', !!user.insurancePartnerProfile.isActive);
        }

        return badges;
    }

    private reviewSummary(reviews: Array<{ rating: number }>) {
        const count = reviews.length;
        const average = count
            ? Math.round((reviews.reduce((sum, review) => sum + review.rating, 0) / count) * 10) / 10
            : 0;
        const distribution = [5, 4, 3, 2, 1].map((star) => ({
            star,
            count: reviews.filter((review) => review.rating === star).length,
        }));
        return { average, count, distribution };
    }

    /**
     * Generic profile reviews reuse the existing SellerProfile/SellerReview
     * storage so existing marketplace reputation is preserved. Keep the legacy
     * seller reliability score in sync whenever one of those shared reviews is
     * created or changed, otherwise /seller/:id and /profile/:id could disagree.
     */
    private async recalculateReliabilityScore(sellerProfileId: string) {
        const profile = await this.prisma.sellerProfile.findUnique({
            where: { id: sellerProfileId },
            include: { reviews: { select: { rating: true } } },
        });
        if (!profile) return;

        const response = await loadResponseStats(this.prisma, profile.userId);
        const reliabilityScore = computeReliabilityScore({
            ratings: profile.reviews.map(r => r.rating),
            responseRate: response.responseRate,
            totalSales: profile.totalSales,
            totalListings: profile.totalListings,
        });

        await this.prisma.sellerProfile.update({
            where: { id: sellerProfileId },
            data: {
                reliabilityScore,
                responseRate: response.responseRate ?? 0,
                avgResponseHours: response.avgResponseHours,
            },
        });
    }

    async getPublicProfile(userId: string) {
        // Public identity is only available after the account has verified its
        // email. Keep the account record itself intact so verification can be
        // completed later; this gate only removes unverified accounts from
        // visitor-facing surfaces.
        const user = await this.prisma.user.findFirst({
            where: {
                id: userId,
                deletedAt: null,
                showPublicProfile: true,
                isEmailVerified: true,
            },
            select: {
                id: true,
                firstName: true,
                lastName: true,
                profileImage: true,
                role: true,
                location: true,
                createdAt: true,
                showPublicProfile: true,
                isEmailVerified: true,
                isAddressVerified: true,
                dealerProfile: {
                    select: {
                        id: true,
                        companyName: true,
                        registrationNumber: true,
                        businessAddress: true,
                        logo: true,
                        description: true,
                        phone: true,
                        website: true,
                        openingHours: true,
                        isVerified: true,
                        verificationDate: true,
                    },
                },
                contractorProfile: {
                    select: {
                        businessName: true,
                        serviceArea: true,
                        certifications: true,
                        capabilities: {
                            where: verifiedCapabilityWhere(),
                            select: { serviceType: true, status: true, verificationStatus: true, verificationExpiresAt: true },
                        },
                    },
                },
                financePartnerProfile: {
                    select: { companyName: true, isActive: true },
                },
                insurancePartnerProfile: {
                    select: { companyName: true, isActive: true },
                },
                sellerProfile: {
                    select: {
                        id: true,
                        reviews: { select: { rating: true } },
                    },
                },
            },
        });

        if (!user) {
            throw new NotFoundException('Profile not found');
        }

        const personalName = [user.firstName, user.lastName].filter(Boolean).join(' ') || 'CarMazium Member';
        const businessName = user.dealerProfile?.companyName || user.contractorProfile?.businessName || null;
        const displayName = businessName || personalName;
        const avatar = user.dealerProfile?.logo || user.profileImage || null;
        const accountLabel = user.dealerProfile || user.role === UserRole.DEALER || user.role === UserRole.CONTRACTOR
            ? 'Partner Account'
            : 'Personal Account';

        return {
            id: user.id,
            displayName,
            avatar,
            accountLabel,
            role: user.role,
            firstName: user.firstName,
            lastName: user.lastName,
            profileImage: user.profileImage,
            location: user.location,
            memberSince: user.createdAt,
            verification: {
                email: user.isEmailVerified,
                address: user.isAddressVerified,
                business: !!user.dealerProfile?.isVerified,
            },
            business: user.dealerProfile,
            provider: user.contractorProfile
                ? {
                    businessName,
                    serviceArea: user.contractorProfile.serviceArea,
                    certifications: user.contractorProfile.certifications,
                }
                : null,
            badges: this.buildBadges(user),
            rating: this.reviewSummary(user.sellerProfile?.reviews ?? []),
        };
    }

    async getReceivedReviews(userId: string, page = 1, limit = 10) {
        const target = await this.prisma.user.findFirst({
            where: {
                id: userId,
                deletedAt: null,
                showPublicProfile: true,
                isEmailVerified: true,
            },
            select: { id: true, sellerProfile: { select: { id: true } } },
        });
        if (!target) throw new NotFoundException('Profile not found');
        if (!target.sellerProfile) return { data: [], total: 0, page, limit };

        const skip = (page - 1) * limit;
        const reviewWhere = {
            sellerId: target.sellerProfile.id,
            reviewer: {
                isEmailVerified: true,
                deletedAt: null,
                showPublicProfile: true,
            },
        };
        const [data, total] = await this.prisma.$transaction([
            this.prisma.sellerReview.findMany({
                where: reviewWhere,
                select: {
                    id: true,
                    rating: true,
                    comment: true,
                    listingId: true,
                    createdAt: true,
                    updatedAt: true,
                    reviewer: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            profileImage: true,
                            dealerProfile: { select: { companyName: true, logo: true } },
                        },
                    },
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit,
            }),
            this.prisma.sellerReview.count({ where: reviewWhere }),
        ]);

        return {
            data: data.map((review) => ({
                ...review,
                reviewer: {
                    id: review.reviewer.id,
                    displayName: review.reviewer.dealerProfile?.companyName
                        || [review.reviewer.firstName, review.reviewer.lastName].filter(Boolean).join(' ')
                        || 'CarMazium Member',
                    avatar: review.reviewer.dealerProfile?.logo || review.reviewer.profileImage || null,
                },
            })),
            total,
            page,
            limit,
        };
    }

    async getReviewsGiven(reviewerId: string, page = 1, limit = 10, publicOnly = false) {
        const skip = (page - 1) * limit;
        const where = publicOnly
            ? {
                reviewerId,
                sellerProfile: {
                    user: {
                        isEmailVerified: true,
                        deletedAt: null,
                        showPublicProfile: true,
                    },
                },
            }
            : { reviewerId };

        const [data, total] = await this.prisma.$transaction([
            this.prisma.sellerReview.findMany({
                where,
                select: {
                    id: true,
                    rating: true,
                    comment: true,
                    listingId: true,
                    createdAt: true,
                    updatedAt: true,
                    sellerProfile: {
                        select: {
                            user: {
                                select: {
                                    id: true,
                                    firstName: true,
                                    lastName: true,
                                    profileImage: true,
                                    dealerProfile: { select: { companyName: true, logo: true } },
                                },
                            },
                        },
                    },
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit,
            }),
            this.prisma.sellerReview.count({ where }),
        ]);

        return {
            data: data.map((review) => {
                const target = review.sellerProfile.user;
                return {
                    id: review.id,
                    rating: review.rating,
                    comment: review.comment,
                    listingId: review.listingId,
                    createdAt: review.createdAt,
                    updatedAt: review.updatedAt,
                    target: {
                        id: target.id,
                        displayName: target.dealerProfile?.companyName
                            || [target.firstName, target.lastName].filter(Boolean).join(' ')
                            || 'CarMazium Member',
                        avatar: target.dealerProfile?.logo || target.profileImage || null,
                    },
                };
            }),
            total,
            page,
            limit,
        };
    }

    private async hasCompletedInteraction(firstUserId: string, secondUserId: string, listingId?: string) {
        const [sale, delivery, serviceJob, auction] = await Promise.all([
            this.prisma.sale.findFirst({
                where: {
                    ...(listingId ? { listingId } : {}),
                    OR: [
                        { sellerId: firstUserId, buyerId: secondUserId },
                        { sellerId: secondUserId, buyerId: firstUserId },
                    ],
                },
                select: { listingId: true },
            }),
            this.prisma.deliveryRequest.findFirst({
                where: {
                    status: DeliveryStatus.COMPLETED,
                    ...(listingId ? { listingId } : {}),
                    OR: [
                        { buyerId: firstUserId, sellerId: secondUserId },
                        { buyerId: secondUserId, sellerId: firstUserId },
                    ],
                },
                select: { listingId: true },
            }),
            listingId ? Promise.resolve(null) : this.prisma.serviceJob.findFirst({
                where: {
                    status: ServiceJobStatus.RELEASED,
                    payment: { is: { status: ServicePaymentStatus.RELEASED } },
                    OR: [
                        { customerId: firstUserId, contractor: { is: { userId: secondUserId } } },
                        { customerId: secondUserId, contractor: { is: { userId: firstUserId } } },
                    ],
                },
                select: { id: true, customerId: true, contractorId: true },
                orderBy: [{ completedAt: 'desc' }, { id: 'asc' }],
            }),
            this.prisma.auction.findFirst({
                where: {
                    handoverSubmittedAt: { not: null },
                    ...(listingId ? { listingId } : {}),
                    OR: [
                        { winnerId: firstUserId, listing: { sellerId: secondUserId } },
                        { winnerId: secondUserId, listing: { sellerId: firstUserId } },
                    ],
                },
                select: { listingId: true },
            }),
        ]);

        return {
            eligible: !!(sale || delivery || serviceJob || auction),
            serviceJob,
            listingId: sale?.listingId || delivery?.listingId || auction?.listingId || null,
        };
    }

    async submitReview(reviewerId: string, targetUserId: string, dto: CreateProfileReviewDto & { listingId?: string }) {
        if (reviewerId === targetUserId) {
            throw new BadRequestException('You cannot review your own profile.');
        }

        const target = await this.prisma.user.findFirst({
            where: { id: targetUserId, deletedAt: null },
            select: { id: true },
        });
        if (!target) throw new NotFoundException('Profile not found');

        const interaction = await this.hasCompletedInteraction(reviewerId, targetUserId, dto.listingId);
        if (!interaction.eligible) {
            throw new ForbiddenException(
                'Reviews can only be left after a completed CarMazium vehicle transaction, handover, delivery or service job with this profile.',
            );
        }

        const reviewProfile = await this.ensureReviewProfile(targetUserId);
        // Both service review entry points write the same job receipt. The database
        // projects it into the existing account reviews without double counting.
        if (!interaction.listingId && interaction.serviceJob?.customerId === reviewerId) {
            const job = interaction.serviceJob;
            const review = await this.prisma.$transaction(async tx => {
                const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
                    INSERT INTO service_reviews ("jobId", "customerId", "contractorId", rating, comment)
                    VALUES (${job.id}, ${reviewerId}, ${job.contractorId}, ${dto.rating}, ${dto.comment?.trim() || null})
                    ON CONFLICT ("jobId") DO UPDATE SET rating = EXCLUDED.rating,
                        comment = EXCLUDED.comment, "updatedAt" = now()
                    RETURNING id
                `);
                const canonical = await tx.sellerReview.findUnique({
                    where: { id: `service-review:${rows[0].id}` },
                });
                if (!canonical) throw new ConflictException('Account review synchronisation is unavailable. Please retry later.');
                return canonical;
            });
            await this.recalculateReliabilityScore(reviewProfile.id);
            return review;
        }
        const existing = await this.prisma.sellerReview.findFirst({
            where: { sellerId: reviewProfile.id, reviewerId, ...(dto.listingId ? { listingId: dto.listingId } : {}), NOT: { id: { startsWith: 'service-review:' } } },
            orderBy: { createdAt: 'desc' },
        });

        let review;
        if (existing) {
            review = await this.prisma.sellerReview.update({
                where: { id: existing.id },
                data: {
                    rating: dto.rating,
                    comment: dto.comment?.trim() || null,
                    ...(existing.listingId ? {} : interaction.listingId ? { listingId: interaction.listingId } : {}),
                },
            });
        } else {
            review = await this.prisma.sellerReview.create({
                data: {
                    sellerId: reviewProfile.id,
                    reviewerId,
                    listingId: interaction.listingId,
                    rating: dto.rating,
                    comment: dto.comment?.trim() || null,
                },
            });
        }

        await this.recalculateReliabilityScore(reviewProfile.id);
        return review;
    }
}
