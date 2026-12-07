import { observeConnectPayout } from './connect-payout-monitor';
import { assertServiceCheckoutReceipt } from './service-checkout-receipt';
import { Injectable, BadRequestException, NotFoundException, ForbiddenException, ConflictException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { ModuleRef } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { buyerFeeDeadlineAt } from '../auctions/buyer-fee-deadline';
import { HpiService } from '../hpi/hpi.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EmailService } from '../email/email.service';
import { resolveFrontendUrl } from '../core/frontend-url';
import { getListingSubmissionReadiness } from '../listings/listing-readiness';
import { isAdminGrantedFreePurchaseTransaction } from '../free-listings/free-purchase-grant.constants';
import { FreeListingGrantsService } from '../free-listings/free-listing-grants.service';
import {
    assertDealerPermission,
    DealerPermission,
    resolveDealerActor,
} from '../dealers/dealer-access';

@Injectable()
export class PaymentsService {
    private readonly logger = new Logger(PaymentsService.name);
    private pendingListingReconciliationActive = false;

    constructor(
        private readonly prisma: PrismaService,
        private readonly config: ConfigService,
        private readonly hpiService: HpiService,
        private readonly notificationsService: NotificationsService,
        private readonly emailService: EmailService,
        private readonly moduleRef: ModuleRef,
    ) {}

    private async getListingFeeReadiness(listingId: string) {
        const listing = await this.prisma.listing.findUnique({
            where: { id: listingId },
            include: {
                hpiReport: { select: { id: true } },
            },
        });

        if (!listing || listing.deletedAt) {
            throw new NotFoundException('Listing not found');
        }

        const readiness = getListingSubmissionReadiness(listing, {
            hasRequiredHpi: Boolean(listing.hpiReport),
        });

        return { listing, ...readiness };
    }

    /** Shares the listing row lock with admin fee waivers; never charge a waived fee. */
    private async reserveListingFeeTransaction(listingId: string, userId: string, amount: number, description: string) {
        return this.prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT id FROM public.listings WHERE id = ${listingId} FOR UPDATE`;
            const current = await tx.listing.findUnique({ where: { id: listingId } });
            const completed = await tx.transaction.findFirst({ where: { listingId, type: 'LISTING_FEE', status: 'COMPLETED', deletedAt: null } });
            if (completed) throw new BadRequestException('This retail listing fee has already been paid or waived. Refresh your listing; no further payment is needed.');
            if (!current || current.deletedAt || current.type !== 'CLASSIFIED' || current.status !== 'DRAFT') {
                throw new BadRequestException('Only an unpaid retail draft can start a listing checkout. Refresh your listing.');
            }
            return tx.transaction.create({ data: { listingId, userId, amount, type: 'LISTING_FEE', status: 'PENDING', description } });
        }, { isolationLevel: 'Serializable' });
    }

    private assertListingFeeReady(
        readiness: { missingFields: string[] },
    ): void {
        if (readiness.missingFields.length > 0) {
            throw new BadRequestException(
                `Listing is not ready for payment. Missing: ${readiness.missingFields.join(', ')}.`,
            );
        }
    }

    /**
     * Standard includes the HPI report. Premium includes Standard benefits, so
     * it includes HPI as well. The HPI row is idempotent and only registers the
     * report request; an admin can prepare/attach it afterwards.
     */
    private async ensureIncludedHpiForTier(
        listingId: string,
        badgeTier: string | undefined,
        transactionId?: string,
    ): Promise<void> {
        if (badgeTier !== 'STANDARD' && badgeTier !== 'PREMIUM') return;

        const listing = await this.prisma.listing.findUnique({
            where: { id: listingId },
            select: { vrm: true },
        });
        if (!listing) return;

        await this.hpiService.createPendingReport(
            listingId,
            listing.vrm || '',
            transactionId,
        );
    }

    /**
     * A Stripe success proves money was paid, not that the listing is currently
     * fit for review. Old/in-flight sessions are therefore revalidated here.
     * Payment remains COMPLETED either way; an incomplete listing stays editable
     * and publishListing() can reuse the completed fee after the seller fixes it.
     */
    private async submitPaidListingIfReady(
        listingId: string,
        badgeTier?: string,
    ): Promise<boolean> {
        const readiness = await this.getListingFeeReadiness(listingId);

        if (!readiness.ready) {
            if (badgeTier && ['BASIC', 'STANDARD', 'PREMIUM'].includes(badgeTier)) {
                await this.prisma.listing.update({
                    where: { id: listingId },
                    data: { badgeTier: badgeTier as any },
                });
            }

            this.logger.warn(
                `Paid listing ${listingId} remains out of review because submission requirements are incomplete: ${readiness.missingFields.join(', ')}`,
            );
            return false;
        }

        // Never use a delayed/stale payment event to demote or resurrect a
        // listing that has already moved beyond the editable/review lifecycle.
        if (!['DRAFT', 'REJECTED', 'PENDING_REVIEW'].includes(readiness.listing.status)) {
            this.logger.warn(
                `Ignoring listing-fee submission transition for ${listingId} because current status is ${readiness.listing.status}`,
            );
            return false;
        }

        const updateData: Record<string, unknown> = {
            status: 'PENDING_REVIEW',
            rejectionReason: null,
        };
        if (badgeTier && ['BASIC', 'STANDARD', 'PREMIUM'].includes(badgeTier)) {
            updateData.badgeTier = badgeTier;
        }

        await this.prisma.listing.update({
            where: { id: listingId },
            data: updateData as any,
        });

        if (readiness.listing.status !== 'PENDING_REVIEW') {
            this.notifyListingSubmittedForReview(listingId).catch(() => { });
        }

        return true;
    }

    /**
     * Notify a seller in-app that their listing fee payment went through and the
     * listing is now awaiting admin review. Best-effort — must never block the
     * webhook handler that triggered it.
     */
    private async notifyListingSubmittedForReview(listingId: string) {
        try {
            const listing = await this.prisma.listing.findUnique({
                where: { id: listingId },
                select: { id: true, title: true, sellerId: true },
            });
            if (!listing?.sellerId) return;
            const notification = await this.notificationsService.create({
                userId: listing.sellerId,
                type: 'LISTING_SUBMITTED',
                title: 'Listing Submitted for Review',
                message: `"${listing.title}" has been submitted and is awaiting admin review before it goes live.`,
                link: '/dashboard/seller/listings',
                entityType: 'Listing',
                entityId: listing.id,
                actionType: 'SUBMITTED',
            }).catch(() => null);
        } catch {
            // best-effort only
        }
    }

    // Prices in GBP
    private readonly HPI_REPORT_PRICE = 9.99;
    private readonly LISTING_FEES = {
        BASIC: 1.00,  // £1 one-off
        STANDARD: 10.00,
        PREMIUM: 25.00,
    };
    private readonly BOOST_PRICE = 25.00;

    /**
     * Lazily create a Stripe SDK instance.
     */
    /**
     * Records a paid Trade Exchange service job. Lives here rather than in
     * ServicesService because ServicesModule imports PaymentsModule for the
     * Stripe client and the transfer helper; importing back the other way
     * would be a cycle. The notifications for this event are sent by
     * ServicesService.markPaid, which this delegates to via a late-bound
     * lookup so the dependency stays one-directional.
     */
    private async markServiceJobPaid(jobId: string, paymentId: string, paymentIntentId: string | null) {
        try {
            const { ServicesService } = await import('../services/services.service');
            const services = this.moduleRef.get(ServicesService, { strict: false });
            await services.markPaid(jobId, paymentId, paymentIntentId);
        } catch (e: any) {
            this.logger.error(`SERVICE_JOB webhook for job ${jobId} failed: ${e?.message}`);
            throw e; // let Stripe retry
        }
    }

    /** Shared by webhook, checkout retries, cancellation and expiry reconciliation. */
    async validateServiceCheckoutReceipt(session: any, jobId: string, paymentId: string) {
        const payment = await this.prisma.servicePayment.findUnique({
            where: { id: paymentId }, include: { job: { select: { customerId: true } } },
        });
        if (payment?.jobId !== jobId) throw new ConflictException('Service payment receipt requires reconciliation.');
        assertServiceCheckoutReceipt(session, payment, this.isStripeInTestMode());
    }

    /**
     * The Stripe client, for modules that create their own Checkout sessions
     * or refunds (ServicesModule) but must not duplicate the SDK setup. The
     * webhook handling stays here; only the client is shared.
     */
    async getStripeClient() {
        return this.getStripe();
    }

    /**
     * Whether a connected account can receive CarMazium's provider transfer.
     *
     * TradeXchange uses separate charges and transfers: the customer charge is
     * created on CarMazium's platform account, so provider-side
     * `charges_enabled` is not a prerequisite. We require a submitted account,
     * payouts enabled, no currently-due verification blockers, and an active
     * transfers capability when Stripe exposes that capability on the v1
     * Account object.
     */
    private connectTransferReady(account: any): boolean {
        if (!account || account.deleted || !account.details_submitted || !account.payouts_enabled) {
            return false;
        }
        if (account.requirements?.currently_due?.length) return false;
        const transfers = account.capabilities?.transfers;
        return transfers === undefined || transfers === 'active';
    }

    /**
     * Refresh Stripe Connect payout readiness from Stripe itself.
     *
     * The database flag is only a cache: Stripe can add requirements or disable
     * payouts after onboarding. TradeXchange calls this before a provider takes
     * new paid work so a stale webhook/cache cannot create an unpayable job.
     */
    async refreshConnectAccountReadiness(accountId: string): Promise<{ ready: boolean; accountId: string }> {
        const stripe = await this.getStripe();
        const account: any = await stripe.accounts.retrieve(accountId);
        const ready = this.connectTransferReady(account);

        await this.prisma.user.updateMany({
            where: { stripeConnectAccountId: accountId },
            data: { stripeConnectOnboardingComplete: ready },
        });

        return { ready, accountId };
    }

    observeConnectPayout(raw: Buffer, signature: string) {
        return observeConnectPayout(this.prisma, this.config, () => this.getStripe(), raw, signature);
    }

    private async getStripe() {
        const Stripe = (await import('stripe')).default;
        return new Stripe(this.config.get<string>('STRIPE_SECRET_KEY')!, {
            apiVersion: '2026-02-25.clover',
        });
    }

    /**
     * True when the configured secret key is a test-mode key.
     * Used to skip actions that can't work in sandbox (e.g. transfers to live-mode
     * Connect accounts) without needing a separate feature flag — automatically
     * flips back off when the live key is restored.
     */
    isStripeInTestMode(): boolean {
        const key = this.config.get<string>('STRIPE_SECRET_KEY') ?? '';
        return key.startsWith('sk_test_');
    }

    /**
     * Create hosted Checkout only for CarMazium's own auction buyer fee.
     * Vehicle purchase money must always be settled directly with the seller.
     */
    private readonly AUCTION_BUYER_FEE = 125;
    private readonly AUCTION_SELLER_BONUS = 100;
    private readonly AUCTION_PLATFORM_FEE = 25;

    /**
     * Apply a confirmed auction buyer-fee transaction to the ended auction.
     * Idempotent so webhook delivery and explicit client reconciliation can race
     * safely without double-applying anything.
     */
    private async getPayableAuctionForWinner(listingId: string, userId: string) {
        const actor = await resolveDealerActor(this.prisma, userId);
        let buyerId = userId;

        if (actor) {
            if (!actor.isVerified) {
                throw new ForbiddenException(
                    'Your dealer account is awaiting verification. Complete KYC before paying an auction buyer fee.',
                );
            }
            assertDealerPermission(
                actor,
                'PAY_AUCTION_FEE',
                'Your dealership role does not allow auction fee payments.',
            );
            buyerId = actor.ownerUserId;
        }

        const auction = await this.prisma.auction.findFirst({
            where: { listingId, status: 'ENDED', deletedAt: null },
        });
        if (!auction?.winnerId) {
            throw new BadRequestException('This listing does not have a payable auction win');
        }
        if (auction.winnerId !== buyerId) {
            throw new ForbiddenException('Only the winning dealership can pay the buyer fee');
        }
        if (auction.buyerFeePaid) {
            throw new BadRequestException('The auction buyer fee has already been paid');
        }
        const deadline = buyerFeeDeadlineAt(auction);
        if (deadline && new Date(deadline).getTime() <= Date.now()) {
            throw new BadRequestException('This auction win has passed its 72-hour buyer fee deadline');
        }
        return { auction, buyerId };
    }

    /** Apply a prospective admin grant before either payment entry point creates a charge. */
    private async applyEligibleBuyerFeeWaiver(auctionId: string, buyerId: string): Promise<void> {
        const grants = this.moduleRef.get(FreeListingGrantsService, { strict: false });
        const waived = await grants.applyPurchaseGrantToAuctionIfEligible(auctionId, buyerId);
        if (waived) {
            throw new ConflictException(
                'Your auction buyer fee has been waived by your admin grant. Refresh your auction to continue without payment.',
            );
        }
    }

    private async markAuctionBuyerFeePaid(
        transactionId: string,
        listingId: string | null | undefined,
        buyerId: string | null | undefined,
    ): Promise<boolean> {
        if (!listingId || !buyerId) return false;

        // Confirm that the processor's successful callback refers to our
        // actual completed £125 platform-fee record for this exact winner.
        const fee = await this.prisma.transaction.findUnique({
            where: { id: transactionId },
            select: {
                id: true, listingId: true, userId: true, type: true,
                status: true, amount: true, deletedAt: true, createdAt: true,
            },
        });
        if (!fee || fee.deletedAt || fee.listingId !== listingId ||
            fee.userId !== buyerId || fee.type !== 'COMMISSION' ||
            fee.status !== 'COMPLETED' || Number(fee.amount) !== this.AUCTION_BUYER_FEE) {
            this.logger.error('Completed auction fee could not be validated: ' + transactionId);
            return false;
        }

        // A completed fee for a previous auction run must never be assigned
        // to a new win on a reused listing, even if the same dealer wins again.
        const observed = await this.prisma.auction.findFirst({
            where: { listingId, deletedAt: null },
            select: {
                id: true, status: true, winnerId: true, wonAt: true,
                buyerFeePaid: true, buyerFeeTransactionId: true,
            },
        });
        if (!observed || observed.status !== 'ENDED' || observed.winnerId !== buyerId ||
            (observed.wonAt && fee.createdAt < observed.wonAt)) {
            this.logger.error(
                'Captured auction fee ' + transactionId +
                ' refers to an expired, reassigned, or later auction run; finance review required.',
            );
            return false;
        }
        if (observed.buyerFeePaid) {
            return observed.buyerFeeTransactionId === transactionId;
        }

        // Conditional row update obtains the same auction lock as the guarded
        // expiry transaction and verifies that its run (wonAt) is unchanged.
        const claimed = await this.prisma.auction.updateMany({
            where: {
                id: observed.id, listingId, deletedAt: null,
                status: 'ENDED', winnerId: buyerId, wonAt: observed.wonAt,
                buyerFeePaid: false, buyerFeeTransactionId: null,
            },
            data: { buyerFeePaid: true, buyerFeeTransactionId: transactionId },
        });
        if (claimed.count === 1) return true;

        const current = await this.prisma.auction.findFirst({
            where: { listingId, deletedAt: null },
            select: {
                id: true, status: true, winnerId: true, wonAt: true,
                buyerFeePaid: true, buyerFeeTransactionId: true,
            },
        });
        if (current?.id === observed.id &&
            current?.wonAt?.getTime() === observed.wonAt?.getTime() &&
            current.status === 'ENDED' && current.winnerId === buyerId &&
            current.buyerFeePaid && current.buyerFeeTransactionId === transactionId) {
            return true; // Exact webhook/client retry on the same auction run.
        }

        // Never silently reinstate a cancelled win or treat a successful
        // but unapplied charge as refunded. Preserve the completed transaction
        // so finance can verify and determine whether a refund is required.
        this.logger.error(
            'Captured auction fee ' + transactionId +
            ' was not applied to current auction state. Finance review required before refunding.',
        );
        return false;
    }

    /**
     * Reserve the buyer fee under the auction row lock used by expiry and
     * free-purchase grants. The initial eligibility read is not sufficient:
     * a waiver, payment or cancellation can occur before Stripe is called.
     */
    private async reserveAuctionBuyerFeeTransaction(
        auctionId: string,
        listingId: string,
        buyerId: string,
        description: string,
    ) {
        return this.prisma.$transaction(async (tx) => {
            const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
                SELECT "id" FROM "auctions" WHERE "id" = ${auctionId} FOR UPDATE
            `);
            if (!locked.length) {
                throw new BadRequestException('The auction win is no longer available for payment.');
            }
            const auction = await tx.auction.findUnique({
                where: { id: auctionId },
                select: {
                    id: true, listingId: true, status: true, deletedAt: true,
                    winnerId: true, wonAt: true, buyerFeePaid: true,
                    buyerFeeTransactionId: true,
                },
            });
            if (!auction || auction.listingId !== listingId || auction.deletedAt ||
                auction.status !== 'ENDED' || auction.winnerId !== buyerId) {
                throw new BadRequestException('The auction winner changed or this win is no longer payable.');
            }
            if (auction.buyerFeePaid || auction.buyerFeeTransactionId) {
                throw new ConflictException('The buyer fee has already been paid or waived.');
            }
            const deadline = buyerFeeDeadlineAt(auction);
            if (deadline && new Date(deadline).getTime() <= Date.now()) {
                throw new BadRequestException('This auction win has passed its 72-hour buyer fee deadline');
            }

            // An existing current-run pending checkout may still capture.
            // A second checkout and an automatic waiver must wait until the
            // original processor payment has been reconciled.
            const existing = await tx.transaction.findFirst({
                where: {
                    listingId, userId: buyerId, type: 'COMMISSION',
                    deletedAt: null, status: { in: ['PENDING', 'COMPLETED'] },
                    ...(auction.wonAt ? { createdAt: { gte: auction.wonAt } } : {}),
                },
                select: { id: true, status: true },
            });
            if (existing) {
                throw new ConflictException(
                    'A buyer-fee payment is already started or completed for this auction. ' +
                    'Check its status or contact support before trying again.',
                );
            }
            return tx.transaction.create({
                data: {
                    listingId, userId: buyerId, amount: this.AUCTION_BUYER_FEE,
                    type: 'COMMISSION', status: 'PENDING', description,
                },
            });
        }, { maxWait: 5000, timeout: 10000 });
    }

    async createCheckoutSession(
        listingId: string,
        userId: string,
        clientAmount: number,
        type: 'DEPOSIT' | 'FULL_PAYMENT' | 'COMMISSION',
        currency = 'gbp',
    ) {
        if (type !== 'COMMISSION') {
            throw new BadRequestException(
                'CarMazium does not collect vehicle purchase money. Pay the seller directly; this checkout only accepts CarMazium platform fees.',
            );
        }

        if (currency.toLowerCase() !== 'gbp') {
            throw new BadRequestException('The auction buyer fee must be paid in GBP.');
        }

        const listing = await this.prisma.listing.findUnique({
            where: { id: listingId },
        });

        if (!listing || listing.deletedAt) {
            throw new NotFoundException(`Listing "${listingId}" not found`);
        }

        let transactionUserId = userId;
        let payableAuctionId: string | null = null;
        if (type === 'COMMISSION') {
            const payable = await this.getPayableAuctionForWinner(listingId, userId);
            transactionUserId = payable.buyerId;
            payableAuctionId = payable.auction.id;
            await this.applyEligibleBuyerFeeWaiver(payable.auction.id, payable.buyerId);
        }

        // Re-derive the real charge amount server-side instead of trusting the
        // client-supplied `clientAmount` — same fix as createPaymentSheet (F2);
        // see that method's comment for the full rationale. `clientAmount` is
        // kept only as a mismatch-detection log, never used for the actual charge.
        const amount = this.AUCTION_BUYER_FEE;

        if (Math.abs(amount - clientAmount) > 0.01) {
            console.warn(
                `[PaymentsService.createCheckoutSession] client-supplied amount (${clientAmount}) did not match server-derived amount (${amount}) for type=${type} listing=${listingId} user=${userId} — using the server-derived amount.`,
            );
        }

        const stripe = await this.getStripe();
        const baseUrl = resolveFrontendUrl(this.config.get<string>('FRONTEND_URL') || this.config.get<string>('NEXT_PUBLIC_BASE_URL'));

        const descriptionMap: Record<string, string> = {
            COMMISSION: `Auction buyer fee — ${listing.title} (£${this.AUCTION_SELLER_BONUS} seller bonus + £${this.AUCTION_PLATFORM_FEE} platform fee)`,
        };

        const transaction = await this.reserveAuctionBuyerFeeTransaction(
            payableAuctionId!, listingId, transactionUserId,
            descriptionMap[type] ?? `Payment for ${listing.title}`,
        );

        const productNameMap: Record<string, string> = {
            COMMISSION: 'Auction Buyer Fee — Carmazium',
        };

        const productDescMap: Record<string, string> = {
            COMMISSION: `£${this.AUCTION_SELLER_BONUS} reserved for the seller reward after approved handover · £${this.AUCTION_PLATFORM_FEE} platform fee. Qualifying inspection/cancellation cases can receive a full buyer-fee refund.`,
        };

        const session = await stripe.checkout.sessions.create({
            // Eligible methods (including Pay by Bank) are controlled in Stripe settings.
            mode: 'payment',
            line_items: [
                {
                    price_data: {
                        currency,
                        product_data: {
                            name: productNameMap[type] ?? listing.title,
                            description: productDescMap[type],
                            ...(type !== 'COMMISSION' && listing.images?.[0] && !listing.images[0].includes('example.com')
                                ? { images: [listing.images[0]] }
                                : {}),
                        },
                        unit_amount: Math.round(amount * 100),
                    },
                    quantity: 1,
                },
            ],
            metadata: {
                transactionId: transaction.id,
                listingId,
                userId: transactionUserId,
                ...(transactionUserId !== userId ? { actorUserId: userId } : {}),
                type,
            },
            success_url: `${baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${baseUrl}/checkout/cancel?listing_id=${listingId}&type=${type}`,
        });

        // Store Stripe session ID for reconciliation
        await this.prisma.transaction.update({
            where: { id: transaction.id },
            data: { stripePaymentId: session.id },
        });

        return {
            url: session.url,
            sessionId: session.id,
            transactionId: transaction.id,
        };
    }

    /**
     * All seller HPI payment paths must prove ownership/verified dealership
     * authority and use the registration on the persisted listing. Never
     * issue a checkout against a stranger's or a different vehicle's listing.
     */
    private async requireSellerHpiListing(
        listingId: string,
        userId: string,
        requestedVrm: string | undefined,
    ): Promise<string> {
        const listing = await this.prisma.listing.findUnique({
            where: { id: listingId },
            select: { id: true, sellerId: true, vrm: true, deletedAt: true },
        });
        if (!listing || listing.deletedAt) throw new NotFoundException('Vehicle listing not found');
        await this.assertPaymentActorAccess(listing.sellerId, userId, 'MANAGE_INVENTORY');

        const canonicalVrm = String(listing.vrm ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const suppliedVrm = String(requestedVrm ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!canonicalVrm || !suppliedVrm || suppliedVrm !== canonicalVrm) {
            throw new BadRequestException('Vehicle history report registration must match the saved vehicle listing');
        }
        return canonicalVrm;
    }

    /**
     * Create a Stripe Checkout Session for an HPI Report.
     */
    async createHpiSession(vrm: string, userId: string, listingId: string) {
        vrm = await this.requireSellerHpiListing(listingId, userId, vrm);
        const stripe = await this.getStripe();
        const baseUrl = resolveFrontendUrl(this.config.get<string>('FRONTEND_URL'));

        // Create a pending transaction record
        const transaction = await this.prisma.transaction.create({
            data: {
                userId,
                listingId,
                amount: this.HPI_REPORT_PRICE,
                type: 'HPI_REPORT' as any,
                status: 'PENDING',
                description: `Vehicle History Check for ${vrm}`,
            },
        });

        const session = await stripe.checkout.sessions.create({
            // Eligible methods (including Pay by Bank) are controlled in Stripe settings.
            mode: 'payment',
            line_items: [
                {
                    price_data: {
                        currency: 'gbp',
                        product_data: {
                            name: 'Vehicle History Check',
                            description: `Full history check for vehicle ${vrm}`,
                        },
                        unit_amount: Math.round(this.HPI_REPORT_PRICE * 100),
                    },
                    quantity: 1,
                },
            ],
            metadata: {
                transactionId: transaction.id,
                userId,
                vrm,
                listingId,
                type: 'HPI_REPORT',
            },
            success_url: `${baseUrl}/sell?hpi_success=true&vrm=${vrm}&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${baseUrl}/sell?hpi_cancel=true`,
        });

        await this.prisma.transaction.update({
            where: { id: transaction.id },
            data: { stripePaymentId: session.id },
        });

        return { url: session.url };
    }

    /**
     * Create a Stripe Checkout Session for a buyer paying to have an HPI
     * report emailed to them personally. Distinct from createHpiSession
     * above (the seller's request-a-report payment) — same £9.99 price,
     * different metadata type, different return destination.
     *
     * returnPath comes from the frontend (whichever page the buyer was on —
     * buy-cars, live auction, or won auction) rather than a fixed URL like
     * the seller flow uses, since this action is available from three
     * different pages. Restricted to known-safe internal paths so it can't
     * be used as an open redirect.
     */
    async createHpiEmailSession(listingId: string, userId: string, returnPath: string) {
        const stripe = await this.getStripe();
        const baseUrl = resolveFrontendUrl(this.config.get<string>('FRONTEND_URL'));

        if (!/^\/(buy-cars|auctions)\//.test(returnPath)) {
            throw new BadRequestException('Invalid return path');
        }

        const listing = await this.prisma.listing.findUnique({
            where: { id: listingId },
            select: { vrm: true },
        });
        if (!listing) throw new NotFoundException('Listing not found');

        const transaction = await this.prisma.transaction.create({
            data: {
                userId,
                listingId,
                amount: this.HPI_REPORT_PRICE,
                type: 'HPI_REPORT_EMAIL' as any,
                status: 'PENDING',
                description: `Vehicle history report emailed for ${listing.vrm || listingId}`,
            },
        });

        const session = await stripe.checkout.sessions.create({
            // Eligible methods (including Pay by Bank) are controlled in Stripe settings.
            mode: 'payment',
            line_items: [
                {
                    price_data: {
                        currency: 'gbp',
                        product_data: {
                            name: 'Vehicle History Report — Emailed Copy',
                            description: 'Get this vehicle’s history report sent to your email as a PDF',
                        },
                        unit_amount: Math.round(this.HPI_REPORT_PRICE * 100),
                    },
                    quantity: 1,
                },
            ],
            metadata: {
                transactionId: transaction.id,
                userId,
                listingId,
                type: 'HPI_REPORT_EMAIL',
            },
            success_url: `${baseUrl}${returnPath}?hpi_email_success=true&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${baseUrl}${returnPath}?hpi_email_cancel=true`,
        });

        await this.prisma.transaction.update({
            where: { id: transaction.id },
            data: { stripePaymentId: session.id },
        });

        return { url: session.url };
    }

    private async resolveListingFeeBusinessId(
        listingSellerId: string | null | undefined,
        userId: string,
    ): Promise<string> {
        if (!listingSellerId) {
            throw new BadRequestException('Listing does not have a seller');
        }
        if (listingSellerId === userId) return userId;

        const actor = await resolveDealerActor(this.prisma, userId);
        if (!actor || actor.ownerUserId !== listingSellerId) {
            throw new ForbiddenException('You do not have permission to pay for this listing');
        }
        assertDealerPermission(
            actor,
            'PAY_LISTING_FEE',
            'Your dealership role does not allow listing fee payments.',
        );
        return actor.ownerUserId;
    }

    /**
     * Create a Stripe Checkout Session for a Listing Badge Fee.
     */
    async createListingSession(badgeTier: 'BASIC' | 'STANDARD' | 'PREMIUM', userId: string, listingId: string) {
        // Never trust the browser to decide whether a retail listing is free or
        // which paid tier should be charged. The persisted listing is authoritative.
        const [actor, readiness] = await Promise.all([
            this.prisma.user.findUnique({
                where: { id: userId },
                select: { role: true },
            }),
            this.getListingFeeReadiness(listingId),
        ]);
        const { listing } = readiness;

        if (actor?.role === 'ADMIN') {
            throw new BadRequestException(
                'Admin listings are free — no listing fee is charged. Submit the listing directly.',
            );
        }
        const transactionUserId = await this.resolveListingFeeBusinessId(
            listing.sellerId,
            userId,
        );
        if (listing.type !== 'CLASSIFIED') {
            throw new BadRequestException('Auction listings do not require a retail listing fee');
        }

        this.assertListingFeeReady(readiness);

        // Heal legacy FREE retail drafts and always charge using the server-side tier.
        const persistedTier =
            listing.badgeTier === 'FREE' ? 'BASIC' : listing.badgeTier;
        if (!(persistedTier in this.LISTING_FEES)) {
            throw new BadRequestException('Retail listing tier must be BASIC, STANDARD, or PREMIUM');
        }
        const chargeTier = persistedTier as 'BASIC' | 'STANDARD' | 'PREMIUM';

        if (listing.badgeTier !== chargeTier) {
            await this.prisma.listing.update({
                where: { id: listingId },
                data: { badgeTier: chargeTier },
            });
        }
        if (badgeTier !== chargeTier) {
            this.logger.warn(
                `Listing checkout tier mismatch for ${listingId}: client=${badgeTier}, persisted=${chargeTier}; charging persisted tier.`,
            );
        }

        const stripe = await this.getStripe();
        const baseUrl = resolveFrontendUrl(this.config.get<string>('FRONTEND_URL'));
        const amount = this.LISTING_FEES[chargeTier];

        // Create a pending transaction record
        const transaction = await this.reserveListingFeeTransaction(listingId, transactionUserId, amount, `${chargeTier} Listing Fee`);

        const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            line_items: [
                {
                    price_data: {
                        currency: 'gbp',
                        product_data: {
                            name: `CarMazium ${chargeTier} Listing`,
                            description: `Professional listing fee for your vehicle`,
                        },
                        unit_amount: Math.round(amount * 100),
                    },
                    quantity: 1,
                },
            ],
            metadata: {
                transactionId: transaction.id,
                userId: transactionUserId,
                ...(transactionUserId !== userId ? { actorUserId: userId } : {}),
                listingId,
                badgeTier: chargeTier,
                type: 'LISTING_FEE',
            },
            // `type=retail-listing` marks this return URL for marketing trackers.
            success_url: `${baseUrl}/checkout/success?type=retail-listing&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${baseUrl}/dashboard/user?tab=inventory`,
        });

        await this.prisma.transaction.update({
            where: { id: transaction.id },
            data: { stripePaymentId: session.id },
        });

        return { url: session.url };
    }
    /**
     * Create a Stripe PaymentIntent + EphemeralKey for the React Native Payment Sheet.
     * Returns clientSecret, ephemeralKey, customerId, and a transactionId for tracking.
     */
    async createPaymentSheet(
        listingId: string,
        userId: string,
        clientAmount: number,
        type: 'DEPOSIT' | 'FULL_PAYMENT' | 'COMMISSION' | 'LISTING_FEE' | 'HPI_REPORT' | 'HPI_REPORT_EMAIL',
        currency = 'gbp',
        badgeTier?: 'BASIC' | 'STANDARD' | 'PREMIUM',
        vrm?: string,
    ) {
        if (type === 'DEPOSIT' || type === 'FULL_PAYMENT') {
            throw new BadRequestException(
                'CarMazium does not collect vehicle purchase money. Pay the seller directly; Payment Sheet is only for CarMazium platform fees and add-ons.',
            );
        }

        const listing = await this.prisma.listing.findUnique({
            where: { id: listingId },
        });
        if (!listing || listing.deletedAt) {
            throw new NotFoundException(`Listing "${listingId}" not found`);
        }

        const user = await this.prisma.user.findUnique({ where: { id: userId } });
        if (!user) throw new NotFoundException('User not found');

        let transactionUserId = userId;
        let payableAuctionId: string | null = null;
        if (type === 'COMMISSION') {
            const payable = await this.getPayableAuctionForWinner(listingId, userId);
            transactionUserId = payable.buyerId;
            payableAuctionId = payable.auction.id;
            await this.applyEligibleBuyerFeeWaiver(payable.auction.id, payable.buyerId);
        }

        // Re-derive the real charge amount server-side instead of trusting the
        // client-supplied `clientAmount` — without this, a modified client could
        // request a Payment Sheet for an arbitrary (e.g. £1) amount against a real
        // listing/auction and only ever be charged that. `clientAmount` is kept
        // only as a mismatch-detection log, never used to set the actual charge.
        let amount: number;
        switch (type) {
            case 'LISTING_FEE': {
                transactionUserId = await this.resolveListingFeeBusinessId(
                    listing.sellerId,
                    userId,
                );
                if (listing.type !== 'CLASSIFIED') {
                    throw new BadRequestException('Auction listings do not require a retail listing fee');
                }

                const listingFeeReadiness = await this.getListingFeeReadiness(listingId);
                this.assertListingFeeReady(listingFeeReadiness);

                // Mobile Payment Sheet follows the same server-authoritative rule
                // as hosted Checkout: the saved listing tier determines the charge.
                // Heal any legacy FREE retail draft to BASIC (£1).
                const persistedTier = listing.badgeTier === 'FREE' ? 'BASIC' : listing.badgeTier;
                if (!(persistedTier in this.LISTING_FEES)) {
                    throw new BadRequestException('Retail listing tier must be BASIC, STANDARD, or PREMIUM');
                }
                badgeTier = persistedTier as 'BASIC' | 'STANDARD' | 'PREMIUM';
                if (listing.badgeTier !== badgeTier) {
                    await this.prisma.listing.update({
                        where: { id: listingId },
                        data: { badgeTier },
                    });
                }
                amount = this.LISTING_FEES[badgeTier];
                break;
            }
            case 'COMMISSION':
                amount = this.AUCTION_BUYER_FEE;
                break;
            case 'HPI_REPORT':
                vrm = await this.requireSellerHpiListing(listingId, userId, vrm);
                amount = this.HPI_REPORT_PRICE;
                break;
            default:
                throw new BadRequestException('Unsupported CarMazium payment type');
        }

        if (Math.abs(amount - clientAmount) > 0.01) {
            console.warn(
                `[PaymentsService.createPaymentSheet] client-supplied amount (${clientAmount}) did not match server-derived amount (${amount}) for type=${type} badgeTier=${badgeTier ?? 'n/a'} listing=${listingId} user=${userId} — using the server-derived amount.`,
            );
        }

        const stripe = await this.getStripe();

        // Get or create Stripe Customer for this user
        let customerId = user.stripeCustomerId ?? null;
        if (!customerId) {
            const customer = await stripe.customers.create({
                email: user.email,
                name: [user.firstName, user.lastName].filter(Boolean).join(' ') || undefined,
                metadata: { userId },
            });
            customerId = customer.id;
            await this.prisma.user.update({
                where: { id: userId },
                data: { stripeCustomerId: customerId },
            });
        }

        // Create Ephemeral Key (required for Payment Sheet saved cards)
        const ephemeralKey = await stripe.ephemeralKeys.create(
            { customer: customerId },
            { apiVersion: '2026-02-25.clover' },
        );

        const descriptionMap: Record<string, string> = {
            COMMISSION: `Auction buyer fee — ${listing.title}`,
            LISTING_FEE: `${badgeTier ?? ''} Listing Fee — ${listing.title}`.trim(),
            HPI_REPORT: `Vehicle History Check for ${vrm}`,
        };

        // Only buyer-fee reservations need the auction-row lock.
        // Retail listing fees and HPI retain their existing checkout paths.
        const transaction = type === 'COMMISSION'
            ? await this.reserveAuctionBuyerFeeTransaction(
                payableAuctionId!, listingId, transactionUserId,
                descriptionMap[type] ?? `Payment for ${listing.title}`,
            )
            : type === 'LISTING_FEE'
                ? await this.reserveListingFeeTransaction(listingId, transactionUserId, amount, descriptionMap[type])
            : await this.prisma.transaction.create({
                data: {
                    listingId,
                    userId: transactionUserId,
                    amount,
                    type: type as any,
                    status: 'PENDING',
                    description: descriptionMap[type] ?? `Payment for ${listing.title}`,
                },
            });

        // Create Payment Intent
        const paymentIntent = await stripe.paymentIntents.create({
            amount: Math.round(amount * 100),
            currency,
            customer: customerId,
            automatic_payment_methods: { enabled: true },
            metadata: {
                transactionId: transaction.id,
                listingId,
                userId: transactionUserId,
                ...(transactionUserId !== userId ? { actorUserId: userId } : {}),
                type,
                // Only present for LISTING_FEE — the payment_intent.succeeded webhook
                // handler needs this to know which tier to activate the listing at.
                ...(badgeTier ? { badgeTier } : {}),
                // Only present for HPI_REPORT — the webhook needs this to know
                // which VRM to run the check against.
                ...(vrm ? { vrm } : {}),
            },
        });

        // Store Payment Intent ID for reconciliation
        await this.prisma.transaction.update({
            where: { id: transaction.id },
            data: { stripePaymentId: paymentIntent.id },
        });

        return {
            clientSecret: paymentIntent.client_secret,
            ephemeralKey: ephemeralKey.secret,
            customerId,
            transactionId: transaction.id,
            publishableKey: this.config.get<string>('STRIPE_PUBLISHABLE_KEY') ?? '',
        };
    }

    private async assertPaymentActorAccess(
        canonicalUserId: string | null | undefined,
        userId: string,
        permission?: DealerPermission,
    ): Promise<void> {
        if (!canonicalUserId) {
            throw new ForbiddenException('Payment session ownership could not be verified');
        }
        if (canonicalUserId === userId) return;

        if (!permission) {
            throw new ForbiddenException('You do not have permission to access this payment session');
        }

        const actor = await resolveDealerActor(this.prisma, userId);
        if (
            !actor
            || actor.ownerUserId !== canonicalUserId
            || !actor.isVerified
        ) {
            throw new ForbiddenException('You do not have permission to access this payment session');
        }

        assertDealerPermission(
            actor,
            permission,
            'Your dealership role does not allow this payment action.',
        );
    }

    private checkoutSessionPermission(session: any): DealerPermission | undefined {
        const metadata = session?.metadata ?? {};
        if (metadata.type === 'COMMISSION') return 'PAY_AUCTION_FEE';
        if (metadata.type === 'LISTING_FEE') return 'PAY_LISTING_FEE';
        if (metadata.type === 'KYC_VERIFICATION') return 'MANAGE_KYC';
        if (metadata.boostId && metadata.sellerId) return 'MANAGE_INVENTORY';
        return undefined;
    }

    private async assertCheckoutSessionAccess(session: any, userId: string): Promise<void> {
        const metadata = session?.metadata ?? {};
        const canonicalUserId = metadata.userId || metadata.sellerId || null;
        await this.assertPaymentActorAccess(
            canonicalUserId,
            userId,
            this.checkoutSessionPermission(session),
        );
    }

    async getSessionStatus(sessionId: string, userId: string) {
        const stripe = await this.getStripe();
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        await this.assertCheckoutSessionAccess(session, userId);

        return {
            status: session.status,
            paymentStatus: session.payment_status,
            customerEmail: session.customer_details?.email ?? null,
            metadata: session.metadata,
            amountTotal: session.amount_total,
            currency: session.currency,
        };
    }

    /**
     * Get payment history for a user.
     */
    async getPaymentHistory(userId: string) {
        return this.prisma.transaction.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            include: {
                listing: {
                    select: {
                        id: true,
                        title: true,
                        slug: true,
                        images: true,
                        make: true,
                        model: true,
                        year: true,
                    },
                },
            },
        });
    }

    /**
     * Reconcile abandoned Checkout sessions and delayed PaymentIntents.
     *
     * Age is only a query filter, NEVER evidence that money was not paid.
     * An old transaction can be marked FAILED only after Stripe confirms that
     * its specific Checkout Session expired or its PaymentIntent was canceled.
     * Missing Stripe references, account mismatch and API errors remain pending
     * for manual finance review: a false failure would invite duplicate charges.
     *
     * The conditional status update also guards against late, out-of-order
     * webhook events and multiple Fly workers.
     */
    @Cron('0 */30 * * * *', { name: 'reconcile-pending-listing-fees' })
    async reconcilePendingListingFees(): Promise<{
        examined: number; completed: number; failed: number; unresolved: number;
    }> {
        const summary = { examined: 0, completed: 0, failed: 0, unresolved: 0 };
        if (this.pendingListingReconciliationActive) return summary;
        this.pendingListingReconciliationActive = true;
        try {
            // Ignore very fresh checkouts; Stripe webhooks are the primary path.
            const candidates = await this.prisma.transaction.findMany({
                where: {
                    type: 'LISTING_FEE',
                    status: 'PENDING',
                    deletedAt: null,
                    createdAt: { lt: new Date(Date.now() - 60 * 60 * 1000) },
                },
                select: {
                    id: true, listingId: true, amount: true, stripePaymentId: true,
                },
                orderBy: { createdAt: 'asc' },
                take: 75,
            });
            if (!candidates.length) return summary;
            const stripe = await this.getStripe();
            for (const transaction of candidates) {
                summary.examined++;
                const reference = transaction.stripePaymentId;
                if (!reference || (!reference.startsWith('cs_') && !reference.startsWith('pi_'))) {
                    summary.unresolved++;
                    continue;
                }
                try {
                    let paid = false;
                    let irreversiblyUnpaid = false;
                    let receipt: string = reference;
                    let badgeTier: string | undefined;
                    const amountPence = Math.round(Number(transaction.amount) * 100);

                    if (reference.startsWith('cs_')) {
                        const session = await stripe.checkout.sessions.retrieve(reference);
                        const metadata = session.metadata ?? {};
                        if ((metadata.transactionId && metadata.transactionId !== transaction.id)
                            || (metadata.listingId && metadata.listingId !== transaction.listingId)
                            || (metadata.type && metadata.type !== 'LISTING_FEE')
                            || (typeof session.amount_total === 'number' && session.amount_total !== amountPence)) {
                            summary.unresolved++;
                            this.logger.warn('Skipping listing-fee reconciliation: Stripe session identity/amount mismatch.');
                            continue;
                        }
                        paid = session.payment_status === 'paid';
                        irreversiblyUnpaid = session.status === 'expired' && !paid;
                        badgeTier = metadata.badgeTier;
                        receipt = typeof session.payment_intent === 'string' ? session.payment_intent : reference;
                    } else {
                        const intent = await stripe.paymentIntents.retrieve(reference);
                        const metadata = intent.metadata ?? {};
                        if ((metadata.transactionId && metadata.transactionId !== transaction.id)
                            || (metadata.listingId && metadata.listingId !== transaction.listingId)
                            || (metadata.type && metadata.type !== 'LISTING_FEE')
                            || (typeof intent.amount === 'number' && intent.amount !== amountPence)) {
                            summary.unresolved++;
                            this.logger.warn('Skipping listing-fee reconciliation: Stripe intent identity/amount mismatch.');
                            continue;
                        }
                        paid = intent.status === 'succeeded';
                        irreversiblyUnpaid = intent.status === 'canceled';
                        badgeTier = metadata.badgeTier;
                    }

                    if (!paid && !irreversiblyUnpaid) {
                        // Open Checkout, processing asynchronous payments and
                        // retryable card failures are not terminal failures.
                        summary.unresolved++;
                        continue;
                    }

                    const changed = await this.prisma.transaction.updateMany({
                        where: { id: transaction.id, status: 'PENDING', type: 'LISTING_FEE' },
                        data: paid
                            ? { status: 'COMPLETED', stripePaymentId: receipt }
                            : { status: 'FAILED' },
                    });
                    if (changed.count !== 1) continue;

                    if (paid) {
                        summary.completed++;
                        if (transaction.listingId) {
                            // A paid fee is valid independently of readiness;
                            // only completed listing details enter admin review.
                            try {
                                await this.submitPaidListingIfReady(transaction.listingId, badgeTier);
                                await this.ensureIncludedHpiForTier(transaction.listingId, badgeTier, transaction.id);
                            } catch (error) {
                                this.logger.warn('Reconciled fee, but listing follow-up must be retried: ' +
                                    (error instanceof Error ? error.message : 'unknown error'));
                            }
                        }
                    } else {
                        summary.failed++;
                    }
                } catch (error) {
                    summary.unresolved++;
                    // Never turn 'No such checkout.session' or a Stripe outage
                    // into evidence that no money changed hands.
                    this.logger.warn('Listing checkout verification unavailable: ' +
                        (error instanceof Error ? error.message : 'unknown Stripe error'));
                }
            }
            this.logger.log('Listing checkout reconciliation: ' + JSON.stringify(summary));
            return summary;
        } catch (error) {
            this.logger.error('Listing checkout reconciliation failed: ' +
                (error instanceof Error ? error.message : 'unknown error'));
            return summary;
        } finally {
            this.pendingListingReconciliationActive = false;
        }
    }

    /**
     * Handle Stripe webhook events with signature verification.
     */
    async handleWebhook(rawBody: Buffer, signature: string) {
        const stripe = await this.getStripe();
        const webhookSecret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');

        let event: any;
        try {
            event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret!);
        } catch (err: any) {
            throw new BadRequestException(`Webhook signature verification failed: ${err.message}`);
        }

        // Warranty checkout uses the platform account but has its own paid/issued
        // lifecycle. Late-bound lookup avoids a PaymentsModule import cycle.
        if (event.data.object?.metadata?.type === 'WARRANTY_ORDER' ||
            event.type.startsWith('refund.') || event.type.startsWith('charge.dispute.') || event.type === 'charge.refunded') {
            const { WarrantiesService } = await import('../warranties/warranties.service');
            await this.moduleRef.get(WarrantiesService, { strict: false }).handleStripeEvent(event.type, event.data.object);
            if (event.data.object?.metadata?.type === 'WARRANTY_ORDER') return { received: true };
        }

        switch (event.type) {
            case 'refund.created':
            case 'refund.updated':
            case 'refund.failed':
            case 'transfer.created':
            case 'transfer.updated':
            case 'transfer.reversed':
            case 'charge.dispute.created':
            case 'charge.dispute.updated':
            case 'charge.dispute.closed': {
                const { ServicesService } = await import('../services/services.service');
                const services = this.moduleRef.get(ServicesService, { strict: false });
                await services.reconcileSettlementEvent(event.type, event.data.object);
                break;
            }
            case 'checkout.session.completed':
            case 'checkout.session.async_payment_succeeded': {
                const session = event.data.object;
                const { transactionId, listingId, type, boostId, kycId } = session.metadata ?? {};

                // All Checkout products must wait for confirmed funds. Bank
                // authorization / completed checkout alone is not settlement.
                if (session.payment_status !== 'paid') {
                    this.logger.warn('Keeping unpaid checkout pending: ' + session.id);
                    break;
                }

                // 0. Handle Dealer KYC £1 verification fee
                if (type === 'KYC_VERIFICATION' && kycId) {
                    await this.markKycFeePaid(kycId, session.payment_intent ?? session.id);
                }

                // 0b. Trade Exchange service job — the customer paid the gross.
                // Funds are held on the platform; the contractor is paid by a
                // Connect transfer when the job is confirmed complete.
                if (type === 'SERVICE_JOB' && session.metadata.jobId && session.metadata.paymentId) {
                    if (session.payment_status !== 'paid' || typeof session.payment_intent !== 'string') {
                        this.logger.warn('Keeping unverified service payment pending: ' + session.id);
                        break;
                    }
                    await this.validateServiceCheckoutReceipt(session, session.metadata.jobId, session.metadata.paymentId);
                    await this.markServiceJobPaid(
                        session.metadata.jobId,
                        session.metadata.paymentId,
                        typeof session.payment_intent === 'string' ? session.payment_intent : null,
                    );
                }

                // 1. Handle Featured Boost (from FeaturedBoostService)
                if (boostId) {
                    await this.prisma.$transaction([
                        this.prisma.featuredBoost.update({
                            where: { id: boostId },
                            data: {
                                isActive: true,
                                stripePaymentId: session.payment_intent ?? session.id,
                            },
                        }),
                        this.prisma.listing.update({
                            where: { id: listingId },
                            data: {
                                isFeatured: true,
                                featuredUntil: new Date(Date.now() + 28 * 24 * 60 * 60 * 1000),
                            },
                        }),
                    ]);
                }

                // 2. Handle Transaction Record
                if (transactionId) {
                    await this.prisma.transaction.update({
                        where: { id: transactionId },
                        data: {
                            status: 'COMPLETED',
                            stripePaymentId: session.payment_intent ?? session.id,
                        },
                    });
                }

                // 3. Handle Specific Types
                if (type === 'DEPOSIT' || type === 'FULL_PAYMENT') {
                    this.logger.warn(
                        `Ignoring retired vehicle-money Stripe side effects for transaction ${transactionId ?? 'unknown'} type=${type}. Vehicle payment must be settled directly with the seller.`,
                    );
                }

                if (type === 'LISTING_FEE' && listingId) {
                    // Payment is recorded above regardless. Submission is a
                    // separate decision and must pass the same authoritative
                    // completeness gate as every other path. HPI is optional.
                    await this.submitPaidListingIfReady(
                        listingId,
                        session.metadata.badgeTier,
                    );
                    await this.ensureIncludedHpiForTier(
                        listingId,
                        session.metadata.badgeTier,
                        transactionId,
                    ).catch(err => {
                        console.error('Failed to register included HPI report after listing payment:', err);
                    });
                }

                if (type === 'HPI_REPORT') {
                    const { vrm } = session.metadata;
                    // Reports are prepared by an admin, so payment only registers
                    // the request — it no longer produces the report itself.
                    this.hpiService.createPendingReport(listingId, vrm, transactionId).catch(err => {
                        console.error('Failed to register HPI report request after payment:', err);
                    });
                }

                if (type === 'HPI_REPORT_EMAIL') {
                    const buyerId: string | undefined = session.metadata?.userId;
                    if (buyerId) {
                        // Delivers immediately if the report's already done, or
                        // queues delivery for when an admin finishes it.
                        this.hpiService.requestEmailDelivery(listingId, buyerId, transactionId).catch(err => {
                            console.error('Failed to register HPI report email delivery after payment:', err);
                        });
                    }
                }

                // Auction buyer fee paid — mark auction and record transaction ID.
                // Shared with native PaymentIntent reconciliation so the two
                // clients cannot drift on the post-payment side effect.
                if (type === 'COMMISSION' && transactionId) {
                    await this.markAuctionBuyerFeePaid(transactionId, listingId, session.metadata?.userId);
                }
                break;
            }

            // ── Payment Sheet (native SDK) ──────────────────────────
            case 'payment_intent.succeeded': {
                const pi = event.data.object;
                const { transactionId, listingId, type, badgeTier, vrm } = pi.metadata ?? {};

                if (transactionId) {
                    await this.prisma.transaction.update({
                        where: { id: transactionId },
                        data: {
                            status: 'COMPLETED',
                            stripePaymentId: pi.id,
                        },
                    });
                }

                if (type === 'LISTING_FEE' && listingId) {
                    await this.submitPaidListingIfReady(listingId, badgeTier);
                    await this.ensureIncludedHpiForTier(
                        listingId,
                        badgeTier,
                        transactionId,
                    ).catch(err => {
                        console.error('Failed to register included HPI report after Payment Sheet listing payment:', err);
                    });
                }

                if (type === 'DEPOSIT' || type === 'FULL_PAYMENT') {
                    this.logger.warn(
                        `Ignoring retired vehicle-money PaymentIntent side effects for transaction ${transactionId ?? 'unknown'} type=${type}. Vehicle payment must be settled directly with the seller.`,
                    );
                }

                if (type === 'COMMISSION' && transactionId) {
                    await this.markAuctionBuyerFeePaid(transactionId, listingId, pi.metadata?.userId);
                }

                if (type === 'HPI_REPORT' && listingId) {
                    this.hpiService.createPendingReport(listingId, vrm, transactionId).catch(err => {
                        console.error('Failed to register HPI report request after Payment Sheet payment:', err);
                    });
                }

                if (type === 'HPI_REPORT_EMAIL' && listingId) {
                    const buyerId: string | undefined = pi.metadata?.userId;
                    if (buyerId) {
                        this.hpiService.requestEmailDelivery(listingId, buyerId, transactionId).catch(err => {
                            console.error('Failed to register HPI report email delivery after Payment Sheet payment:', err);
                        });
                    }
                }
                break;
            }

            case 'checkout.session.expired':
            case 'checkout.session.async_payment_failed': {
                const session = event.data.object;
                const { transactionId, type } = session.metadata ?? {};
                if (type === 'SERVICE_JOB') {
                    const { MarketplaceBookingsService } = await import('../services/marketplace-bookings.service');
                    await this.moduleRef.get(MarketplaceBookingsService, { strict: false }).reconcileFailedCheckout(event.type, session);
                    break;
                }
                if (transactionId) {
                    // A late expiry or async failure must never demote a fee
                    // already confirmed as COMPLETED, or a refunded payment.
                    await this.prisma.transaction.updateMany({
                        where: {
                            id: transactionId,
                            status: 'PENDING',
                            ...(type === 'LISTING_FEE' ? { type: 'LISTING_FEE' } : {}),
                        },
                        data: { status: 'FAILED' },
                    });
                }
                break;
            }

            case 'payment_intent.canceled': {
                const intent = event.data.object;
                const { transactionId, type } = intent.metadata ?? {};
                if (transactionId && type === 'LISTING_FEE') {
                    await this.prisma.transaction.updateMany({
                        where: { id: transactionId, type: 'LISTING_FEE', status: 'PENDING' },
                        data: { status: 'FAILED' },
                    });
                }
                break;
            }

            // Mark seller's Connect onboarding complete as soon as Stripe confirms it.
            // This fires when the seller finishes Stripe's hosted onboarding flow,
            // covering the case where they close the tab before our return_url fires.
            case 'account.updated': {
                const account = event.data.object as any;
                const isComplete = this.connectTransferReady(account);
                // Update in both directions — Stripe can re-add requirements after the fact.
                await this.prisma.user.updateMany({
                    where: { stripeConnectAccountId: account.id },
                    data: { stripeConnectOnboardingComplete: isComplete },
                });
                break;
            }
        }

        return { received: true };
    }

    /**
     * Mark a dealer's £1 KYC verification fee as paid and notify admins.
     * Called from the webhook (primary path) and applyKycFee (fallback path) — both
     * routes converge here so the side effects only ever fire once per dealer.
     */
    private async markKycFeePaid(kycId: string, stripePaymentId: string) {
        const kyc = await this.prisma.dealerKyc.findUnique({
            where: { id: kycId },
            include: { dealerProfile: true },
        });
        if (!kyc) return;

        const userId = kyc.dealerProfile?.userId;
        if (!userId) {
            this.logger.error(`Cannot record KYC payment for ${kycId}: dealer owner is missing`);
            return;
        }

        const wasAlreadyPaid = !!(kyc as any).stripeChargedAt;
        const chargedAt = (kyc as any).stripeChargedAt ?? new Date();
        const existingStatuses = (kyc.documentStatuses as Record<string, any>) || {};

        // The £1 KYC fee is real platform revenue and belongs in the same
        // canonical Transaction ledger as listing fees, HPI and auction fees.
        // It is account-level, so listingId is deliberately null.
        await this.prisma.$transaction(async (tx) => {
            if (!wasAlreadyPaid) {
                await tx.dealerKyc.update({
                    where: { id: kycId },
                    data: {
                        stripeChargedAt: chargedAt,
                        stripePaymentIntentId: stripePaymentId,
                        documentStatuses: {
                            ...existingStatuses,
                            paymentReference: { status: 'APPROVED', note: 'Stripe verified' },
                            paymentScreenshot: { status: 'APPROVED', note: 'Stripe verified' },
                        },
                    } as any,
                });
            }

            await tx.transaction.upsert({
                where: { stripePaymentId },
                create: {
                    listingId: null,
                    userId,
                    amount: 1,
                    type: 'KYC_VERIFICATION' as any,
                    status: 'COMPLETED',
                    stripePaymentId,
                    description: 'One-time dealer identity verification fee',
                    createdAt: chargedAt,
                },
                update: {
                    listingId: null,
                    userId,
                    amount: 1,
                    type: 'KYC_VERIFICATION' as any,
                    status: 'COMPLETED',
                    description: 'One-time dealer identity verification fee',
                },
            });
        });

        // Payment processing is idempotent. A replay repairs a missing ledger
        // row above, but must not send the admin alert twice.
        if (wasAlreadyPaid) return;

        const companyName = kyc.dealerProfile?.companyName ?? 'A dealer';

        // Combined "submitted + fee paid" alert — this is the first point where the
        // submission is actually actionable for admin review.
        const admins = await this.prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true, email: true } });
        await Promise.all(
            admins.map((admin) =>
                this.notificationsService.create({
                    userId: admin.id,
                    type: 'SYSTEM',
                    title: 'Dealer KYC Submitted — £1 Verification Paid',
                    message: `${companyName} has paid the £1 KYC verification fee and is ready for review.`,
                    data: { kycId, stripePaymentId, companyName },
                    link: '/dashboard/admin/dealer-verification',
                }).catch(() => {}),
            ),
        );
        const adminEmails = admins.map((a) => a.email).filter(Boolean);
        if (adminEmails.length > 0) {
            await this.emailService.sendKycSubmissionAdminAlert(adminEmails, companyName).catch(() => {});
        }
    }

    /**
     * Webhook fallback for the £1 dealer KYC verification fee.
     * Called from the success page in case the webhook was delayed or missed.
     */
    async applyKycFee(sessionId: string, userId: string): Promise<{ applied: boolean }> {
        const kyc = await this.prisma.dealerKyc.findFirst({
            where: { stripeCheckoutSessionId: sessionId } as any,
        });
        if (!kyc) return { applied: false };

        const stripe = await this.getStripe();
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        await this.assertCheckoutSessionAccess(session, userId);

        if (session.payment_status !== 'paid' && !(kyc as any).stripeChargedAt) return { applied: false };

        await this.markKycFeePaid(
            kyc.id,
            (kyc as any).stripePaymentIntentId
                ?? (session.payment_intent as string)
                ?? session.id,
        );
        return { applied: true };
    }

    /**
     * Webhook fallback for the auction buyer fee (£125 COMMISSION).
     * Called from the success page in case the webhook was delayed or missed.
     * Verifies the Stripe session and marks buyerFeePaid if confirmed paid.
     */
    async applyAuctionFee(sessionId: string, userId: string): Promise<{ applied: boolean }> {
        const transaction = await this.prisma.transaction.findFirst({
            where: { stripePaymentId: sessionId, type: 'COMMISSION' as any },
        });
        if (!transaction) return { applied: false };
        await this.assertPaymentActorAccess(
            transaction.userId,
            userId,
            'PAY_AUCTION_FEE',
        );

        if (transaction.status !== 'COMPLETED') {
            const stripe = await this.getStripe();
            const session = await stripe.checkout.sessions.retrieve(sessionId);
            if (session.payment_status !== 'paid') return { applied: false };

            await this.prisma.transaction.update({
                where: { id: transaction.id },
                data: { status: 'COMPLETED' },
            });
        }

        const applied = await this.markAuctionBuyerFeePaid(
            transaction.id,
            transaction.listingId,
            transaction.userId,
        );
        return { applied };
    }

    /**
     * Native Payment Sheet equivalent of applyAuctionFee().
     *
     * React Native receives a successful PaymentSheet result before our Stripe
     * webhook is guaranteed to have reached Fly. Reconcile the exact
     * PaymentIntent created for this user/transaction before mobile is allowed
     * to show the auction fee as confirmed.
     */
    async reconcileAuctionFeeIntent(
        transactionId: string,
        userId: string,
    ): Promise<{ applied: boolean; status: string }> {
        const transaction = await this.prisma.transaction.findUnique({
            where: { id: transactionId },
        });
        if (!transaction) {
            throw new NotFoundException('Payment transaction not found');
        }
        if (transaction.userId !== userId) {
            const actor = await resolveDealerActor(this.prisma, userId);
            if (
                !actor
                || actor.ownerUserId !== transaction.userId
                || !actor.isVerified
            ) {
                throw new ForbiddenException('You do not have permission to reconcile this payment');
            }
            assertDealerPermission(
                actor,
                'PAY_AUCTION_FEE',
                'Your dealership role does not allow auction fee payments.',
            );
        }
        if (transaction.type !== ('COMMISSION' as any)) {
            throw new BadRequestException('Transaction is not an auction buyer fee');
        }
        if (!transaction.stripePaymentId?.startsWith('pi_')) {
            throw new BadRequestException('Transaction does not reference a native PaymentIntent');
        }

        const stripe = await this.getStripe();
        const paymentIntent = await stripe.paymentIntents.retrieve(transaction.stripePaymentId);
        const metadata = paymentIntent.metadata ?? {};

        if (
            metadata.transactionId !== transaction.id ||
            metadata.userId !== transaction.userId ||
            metadata.listingId !== transaction.listingId ||
            metadata.type !== 'COMMISSION'
        ) {
            throw new BadRequestException('PaymentIntent metadata does not match this auction fee');
        }

        if (paymentIntent.status !== 'succeeded') {
            return { applied: false, status: paymentIntent.status };
        }

        if (transaction.status !== 'COMPLETED') {
            await this.prisma.transaction.update({
                where: { id: transaction.id },
                data: {
                    status: 'COMPLETED',
                    stripePaymentId: paymentIntent.id,
                },
            });
        }

        const applied = await this.markAuctionBuyerFeePaid(
            transaction.id,
            transaction.listingId,
            transaction.userId,
        );
        return { applied, status: paymentIntent.status };
    }

    /**
     * Webhook fallback for the HPI report fee (£9.99).
     * Called from the /sell page in case the webhook was delayed or missed —
     * without this, ListingWizard.tsx only ever trusted the bare `hpi_success`
     * URL flag with no server-side confirmation, so a delayed/dropped webhook
     * meant the customer paid but the report was never actually generated.
     */
    async applyHpiFee(sessionId: string, userId: string): Promise<{ applied: boolean }> {
        const transaction = await this.prisma.transaction.findFirst({
            where: { stripePaymentId: sessionId, type: 'HPI_REPORT' as any },
        });
        if (!transaction) return { applied: false };
        await this.assertPaymentActorAccess(transaction.userId, userId);

        // Already completed with a report on file — nothing left to do.
        if (transaction.status === 'COMPLETED' && transaction.listingId) {
            const existing = await this.prisma.hpiReport.findUnique({ where: { listingId: transaction.listingId } });
            if (existing) return { applied: true };
        }

        const stripe = await this.getStripe();
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        if (session.payment_status !== 'paid') return { applied: false };

        await this.prisma.transaction.update({
            where: { id: transaction.id },
            data: { status: 'COMPLETED' },
        });

        const vrm = session.metadata?.vrm;
        if (!transaction.listingId || !vrm) return { applied: false };

        try {
            // Idempotent — safe even if the webhook already registered this request.
            await this.hpiService.createPendingReport(transaction.listingId, vrm, transaction.id);
        } catch (err) {
            console.error('Failed to register HPI report request in applyHpiFee fallback:', err);
            return { applied: false };
        }
        return { applied: true };
    }

    /**
     * Webhook fallback for a buyer's "email me this report" fee — same
     * reasoning as applyHpiFee above, mirrored for the buyer-side flow.
     */
    async applyHpiEmailFee(sessionId: string, userId: string): Promise<{ applied: boolean }> {
        const transaction = await this.prisma.transaction.findFirst({
            where: { stripePaymentId: sessionId, type: 'HPI_REPORT_EMAIL' as any },
        });
        if (!transaction) return { applied: false };
        await this.assertPaymentActorAccess(transaction.userId, userId);

        if (transaction.status === 'COMPLETED') {
            // Already registered — requestEmailDelivery is itself idempotent
            // on transactionId, but skip the Stripe round-trip when we can.
            const already = await this.prisma.hpiReportEmailRequest.findFirst({ where: { transactionId: transaction.id } });
            if (already) return { applied: true };
        }

        const stripe = await this.getStripe();
        const session = await stripe.checkout.sessions.retrieve(sessionId);
        if (session.payment_status !== 'paid') return { applied: false };

        await this.prisma.transaction.update({
            where: { id: transaction.id },
            data: { status: 'COMPLETED' },
        });

        const buyerId = session.metadata?.userId;
        if (!transaction.listingId || !buyerId) return { applied: false };

        try {
            await this.hpiService.requestEmailDelivery(transaction.listingId, buyerId, transaction.id);
        } catch (err) {
            console.error('Failed to register HPI report email delivery in applyHpiEmailFee fallback:', err);
            return { applied: false };
        }
        return { applied: true };
    }

    /**
     * Issue a partial Stripe refund of £100 to the auction buyer (platform keeps £25).
     * Legacy compatibility entry point; current handover evidence rejection does
     * not itself refund a fee. Repeated calls reconcile the original refund.
     */
    async issueRefundForAuction(auctionId: string): Promise<number> {
        return this.issueAuctionBuyerFeeRefund(auctionId, 10000);
    }

    /**
     * Full £125 buyer-fee refund after a completed purchase-linked inspection
     * records FAULTS_FOUND. The idempotency key makes a retry safe if Stripe
     * succeeds but the subsequent auction-state transaction has to be retried.
     */
    async issueFullRefundForAuctionInspection(auctionId: string): Promise<number> {
        return this.issueAuctionBuyerFeeRefund(auctionId, 12500);
    }

    /**
     * Full £125 buyer-fee refund for an approved post-sale cancellation.
     * The workflow records the reason; both entry points share a payment-level
     * retry key so simultaneous review paths cannot initiate separate refunds.
     */
    async issueFullRefundForAuctionCancellation(auctionId: string): Promise<number> {
        return this.issueAuctionBuyerFeeRefund(auctionId, 12500);
    }

    private async issueAuctionBuyerFeeRefund(
        auctionId: string,
        targetPence: 10000 | 12500,
    ): Promise<number> {
        const auction = await this.prisma.auction.findUnique({ where: { id: auctionId } });
        if (!auction?.buyerFeeTransactionId) {
            if (targetPence === 10000) return 0;
            throw new BadRequestException('No paid auction buyer fee is recorded');
        }

        const transaction = await this.prisma.transaction.findUnique({
            where: { id: auction.buyerFeeTransactionId },
        });

        // The purchase grant covered the fee at £0, so cancellation/refusal
        // closes the audit transaction without attempting an impossible Stripe
        // refund. Returning 0 lets callers accurately report what was refunded.
        if (isAdminGrantedFreePurchaseTransaction(transaction)) {
            if (targetPence === 12500 && transaction?.status !== ('REFUNDED' as any)) {
                await this.prisma.transaction.update({
                    where: { id: transaction!.id },
                    data: { status: 'REFUNDED' as any },
                });
            }
            return 0;
        }

        if (!transaction?.stripePaymentId) {
            if (targetPence === 10000) return 0;
            throw new BadRequestException('Buyer fee payment reference is missing');
        }

        const stripe = await this.getStripe();
        let paymentIntentId: string | null = null;
        if (transaction.stripePaymentId.startsWith('pi_')) {
            paymentIntentId = transaction.stripePaymentId;
        } else {
            const session = await stripe.checkout.sessions.retrieve(transaction.stripePaymentId);
            paymentIntentId =
                typeof session.payment_intent === 'string'
                    ? session.payment_intent
                    : session.payment_intent?.id ?? null;
        }

        if (!paymentIntentId) {
            throw new BadRequestException('Buyer fee payment could not be resolved for refund');
        }

        // A handover-proof denial may already have refunded £100 of this same
        // £125 fee. Inspection refusal promises a *full* buyer-fee refund, so
        // reconcile existing Stripe refunds and top up only the remainder.
        const existingRefunds = await stripe.refunds.list({
            payment_intent: paymentIntentId,
            limit: 100,
        });
        // Stripe can accept a refund while it is still pending or requires
        // action. Neither is evidence that money has been returned. Keep the
        // calling sale/inspection workflow unresolved until a retry confirms it.
        if (existingRefunds.has_more) {
            throw new ConflictException('Buyer-fee refund history needs review in Stripe before continuing.');
        }
        if (existingRefunds.data.some(refund => !['succeeded', 'failed', 'canceled'].includes(refund.status ?? ''))) {
            throw new ConflictException('The buyer-fee refund is still pending in Stripe. No additional refund was sent. Retry this action after Stripe confirms completion.');
        }
        const alreadyRefunded = existingRefunds.data
            .filter(refund => refund.status === 'succeeded')
            .reduce((sum, refund) => sum + refund.amount, 0);
        const remainingPence = Math.max(0, targetPence - alreadyRefunded);

        if (remainingPence > 0) {
            const refund = await stripe.refunds.create(
                { payment_intent: paymentIntentId, amount: remainingPence },
                { idempotencyKey: `auction-buyer-fee-refund-${transaction.id}-${targetPence}-${remainingPence}` },
            );
            if (refund.status === 'pending' || refund.status === 'requires_action') {
                throw new ConflictException('The buyer-fee refund is processing in Stripe. Retry this action after Stripe confirms completion.');
            }
            if (refund.status !== 'succeeded' || refund.amount !== remainingPence) {
                throw new ConflictException('The buyer-fee refund has not been confirmed. Review the refund in Stripe before continuing.');
            }
        }

        if (transaction.status !== ('REFUNDED' as any)) {
            await this.prisma.transaction.update({
                where: { id: transaction.id },
                data: { status: 'REFUNDED' as any },
            });
        }
        return targetPence / 100;
    }

    /**
     * Transfer the seller payout (£100) to their connected Stripe Express account.
     * Called by AdminService after superadmin approves handover proof.
     */
    async issueSellerPayout(
        stripeConnectAccountId: string,
        amountPence = 10000,
        idempotencyKey?: string,
    ): Promise<string> {
        const stripe = await this.getStripe();
        const transfer = await stripe.transfers.create(
            {
                amount: amountPence,
                currency: 'gbp',
                destination: stripeConnectAccountId,
            },
            idempotencyKey ? { idempotencyKey } : undefined,
        );
        return transfer.id;
    }
}
