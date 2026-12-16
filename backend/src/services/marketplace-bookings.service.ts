import { bindServicePaymentFeePolicy } from '../payments/service-payment-fee-accounting';
import { customerCheckoutTest, assertSandboxDatabase, assertSandboxQuotation, hasQuotationProviderFeePolicy } from './marketplace-fee-policy-snapshot';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';
import { assertServiceAcceptingNewRequests } from './service-availability';
import { purchaseSource, hasPurchaseSource, samePurchaseSource, assertMarketplaceJobPurchase, resolveMarketplacePurchase, activePurchaseJob } from './marketplace-purchase';
import { prepareServiceJobVehicles } from './service-job-vehicles';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { ServicesService } from './services.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { MarketplaceReservationsService } from './marketplace-reservations.service';
import { londonMinuteToUtc, reservationWindows } from './marketplace-reservation-calendar';
import { postcodeArea } from './service-validation';
import { hasCustomerCharge, storedCustomerCharge } from './marketplace-customer-charge';
import { splitMarketplaceGross } from './marketplace-money';
import { marketplacePendingBookingStatus } from './marketplace-booking-status';
import { assertServiceCheckoutBinding } from '../payments/service-checkout-receipt';

const include = {
    job: { include: { payment: true, contractor: true } },
    hold: { include: { quotation: { include: { revision: true } } } },
    events: { orderBy: { sequence: 'desc' as const }, take: 1 },
} satisfies Prisma.MarketplaceBookingInclude;

@Injectable()
export class MarketplaceBookingsService {
    constructor(private readonly db: PrismaService, private readonly config: ConfigService,
        private readonly catalogue: MarketplaceCatalogueService, private readonly reservations: MarketplaceReservationsService,
        private readonly payments: PaymentsService, private readonly services: ServicesService) {}
    private enabled() {
        if (this.config.get('TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED') !== 'true' || this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') !== 'true')
            throw new NotFoundException('Direct bookings are not available.');
    }

    private sandboxCheckoutEnabled() {
        return this.config.get('TRADEXCHANGE_SANDBOX_CHECKOUT_ENABLED') === 'true'
            && this.config.get('TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED') === 'true'
            && this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') === 'true'
            && this.payments.isStripeInTestMode();
    }

    async checkout(userId: string, id: string) {
        try {
            return await this.openCheckout(userId, id);
        } catch (error) {
            const type = (error as { type?: string } | null)?.type;
            if (type === 'StripeConnectionError' || type === 'StripeAPIError' || type === 'StripeRateLimitError') {
                // Stripe may have created the session. Keep the payment for reconciliation on retry.
                throw new ServiceUnavailableException(
                    'Checkout is temporarily unavailable. Refresh this booking and check its payment status before retrying. Do not create another booking.',
                );
            }
            throw error;
        }
    }

    private async openCheckout(userId: string, id: string) {
        this.enabled();
        if (!this.sandboxCheckoutEnabled()) throw new NotFoundException('Sandbox checkout is not available.');
        const permissions = new ServiceCustomerPermissionsService(this.db, this.config);
        const { customerId } = await permissions.job(userId, 'PAY', id);
        const before = await this.record(this.db, id, customerId);
        if (before.job.customerId !== customerId) throw new NotFoundException('Booking not found.');
        const customerCharge=hasCustomerCharge(before.hold.quotation.details);
        if (customerCharge) {
            if (!customerCheckoutTest(this.config)) throw new ConflictException('Customer service charge checkout is disabled.');
            await assertSandboxDatabase(this.db,this.config);
            if ((await (await this.payments.getStripeClient()).balance.retrieve()).livemode!==false)
                throw new ConflictException('Live marketplace checkout is not enabled.');
        }
        const marked = hasQuotationProviderFeePolicy(before.hold.quotation.details);
        if (marked) {
            await assertSandboxQuotation(this.db, this.config, before.hold.quotation.details, {
                capabilityId:before.hold.quotation.revision?.capabilityId, businessUserId:before.job.contractor?.userId ?? '',
            },true);
            if ((await (await this.payments.getStripeClient()).balance.retrieve()).livemode !== false)
                throw new ConflictException('Live marketplace checkout is not enabled.');
        }
        if (before.job.status !== 'ACCEPTED' || !before.job.acceptedAt || before.events[0]?.action !== 'CONFIRMED')
            throw new ConflictException('The selected provider must confirm this booking before checkout.');
        if (!before.job.payment) await assertMarketplaceJobPurchase(this.db, before.job);
        if (before.job.payment?.status === 'PENDING' && !before.job.payment.stripeCheckoutSessionId)
            await this.services.recoverDirectBookingCheckoutSession(id);
        const provider = await this.db.user.findUnique({ where: { id: before.job.contractor!.userId }, select: { stripeConnectAccountId: true } });
        if (!provider?.stripeConnectAccountId) throw new ConflictException('The provider must complete payment onboarding.');
        // Independent API proof of test mode before creating any payment record.
        const stripe = await this.payments.getStripeClient();
        if ((await stripe.balance.retrieve()).livemode !== false) throw new ConflictException('Live marketplace checkout is not enabled.');
        if (!(await this.payments.refreshConnectAccountReadiness(provider.stripeConnectAccountId)).ready)
            throw new ConflictException('The provider is not ready to receive service payments.');
        await this.db.$transaction(async tx => {
            const actor = await permissions.job(userId, 'PAY', id, tx, customerId);
            await tx.$queryRaw(Prisma.sql`SELECT id FROM contractor_capabilities WHERE id = ${before.hold.quotation.revision.capabilityId} FOR UPDATE`);
            await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${id} FOR UPDATE`);
            const b = await this.record(tx, id, customerId), now = new Date();
            if (b.job.status !== 'ACCEPTED' || !b.job.acceptedAt || b.events[0]?.action !== 'CONFIRMED' || b.job.expiresAt <= now)
                throw new ConflictException('This booking is no longer awaiting payment.');
            const row = await this.catalogue.lockExistingBookingRevision(tx, b.hold.quotation.revisionId, b.job.contractor!.userId);
            if (customerCharge!==hasCustomerCharge(b.hold.quotation.details)) throw new ConflictException('Booking policy changed.');
            if (customerCharge) await this.catalogue.lockReservationRevision(tx,b.hold.quotation.revisionId,true,
                b.hold.quotation.details,b.hold.quotation.snapshot);
            if (marked || hasQuotationProviderFeePolicy(b.hold.quotation.details))
                await assertSandboxQuotation(tx, this.config, b.hold.quotation.details, row, true);
            const date = b.hold.serviceDate.toISOString().slice(0, 10);
            if (!reservationWindows(row.configuration, date, row.verificationExpiresAt!, now).some(w => w.startMinute === b.hold.startMinute && w.endMinute === b.hold.endMinute))
                throw new ConflictException('Provider eligibility for this service date has changed.');
            const currentProvider = await tx.user.findUniqueOrThrow({ where: { id: b.job.contractor!.userId }, select: { stripeConnectAccountId: true } });
            if (currentProvider.stripeConnectAccountId !== provider.stripeConnectAccountId)
                throw new ConflictException('Provider payment details changed. Refresh before checkout.');
            const price = (b.hold.quotation.snapshot as any)?.price;
            const gross = b.job.agreedAmountPence;
            if (!price || gross === null || !Number.isSafeInteger(gross) || gross < 30 ||
                price.grossPence !== gross || price.platformFeePence !== b.job.platformFeePence || price.contractorPence !== b.job.contractorAmountPence)
                throw new ConflictException('The stored booking price requires review.');
            const split = customerCharge ? storedCustomerCharge(b.hold.quotation.snapshot) : splitMarketplaceGross(gross);
            if (!b.job.platformFeeRate?.equals('0.09') || split.platformFeePence !== b.job.platformFeePence || split.contractorPence !== b.job.contractorAmountPence)
                throw new ConflictException('The stored booking allocation requires review.');
            await permissions.audit(tx, actor, 'CHECKOUT_REQUESTED', id);
            const feeSource = this.config.get('TRADEXCHANGE_PROCESSING_FEE_SOURCE');
            const feeOptions = { testMode: this.payments.isStripeInTestMode(),
                approvedFeeSource: feeSource === 'STANDARD_CARD_BALANCE_TRANSACTION' || feeSource === 'PAYMENT_FEES_REPORT' ? feeSource : null } as const;
            if (b.job.payment) {
                const p = b.job.payment;
                if (!p.platformFeeRate.equals('0.09') || p.status !== 'PENDING' || p.customerId !== customerId || p.contractorId !== b.job.contractorId ||
                    p.grossPence !== gross || p.platformFeePence !== split.platformFeePence || p.contractorPence !== split.contractorPence)
                    throw new ConflictException('This payment requires reconciliation before checkout.');
                await bindServicePaymentFeePolicy(tx, p.id, feeOptions);
                return;
            }
            await assertMarketplaceJobPurchase(tx, b.job);
            // Stripe requires a new session to last at least 30 minutes.
            // Leave a minute for the network call without extending agreed capacity.
            if (b.job.expiresAt.getTime() - now.getTime() < 31 * 60000)
                throw new ConflictException('Too little time remains for a new checkout. Cancel and check availability again.');
            const createdPayment = await tx.servicePayment.create({ data: {
                jobId: id, customerId, contractorId: b.job.contractorId!, grossPence: gross,
                platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: split.platformFeePence, contractorPence: split.contractorPence,
            } });
            await bindServicePaymentFeePolicy(tx, createdPayment.id, feeOptions);
        });
        return { checkoutUrl: await this.services.startDirectBookingCheckout(userId, id), testMode: true };
    }

    /** Called only after webhook signature verification. Historical obligations
     * must reconcile even while new marketplace bookings are disabled.
     */
    async reconcileFailedCheckout(eventType: string, eventSession: any) {
        if (!['checkout.session.expired', 'checkout.session.async_payment_failed'].includes(eventType) ||
            typeof eventSession?.metadata?.paymentId !== 'string') throw new ConflictException('Service payment failure requires reconciliation.');
        const payment = await this.db.servicePayment.findUnique({ where: { id: eventSession.metadata.paymentId },
            include: { job: { include: { marketplaceBooking: true } } } });
        if (!payment) throw new ConflictException('Service payment failure requires reconciliation.');
        if (!payment.job.marketplaceBooking) return { outcome: 'LEGACY_UNCHANGED' };
        const testMode = this.payments.isStripeInTestMode();
        assertServiceCheckoutBinding(eventSession, payment, testMode);
        const terminalSessionStatus = eventType === 'checkout.session.expired' ? 'expired' : 'complete';
        if (eventSession.status !== terminalSessionStatus || eventSession.payment_status !== 'unpaid')
            throw new ConflictException('Service payment failure requires reconciliation.');
        if (payment.status !== 'PENDING' || payment.job.status !== 'ACCEPTED') return { outcome: 'UNCHANGED' };

        const stripe = await this.payments.getStripeClient();
        // Network calls stay outside locks. A stale failure must not override newer funds.
        let session: any;
        try { session = await stripe.checkout.sessions.retrieve(eventSession.id); }
        catch { throw new ConflictException('Stripe could not confirm the failed payment. The booking remains reserved.'); }
        assertServiceCheckoutBinding(session, payment, testMode);
        if (session.status === 'complete' && session.payment_status === 'paid') {
            await this.payments.validateServiceCheckoutReceipt(session, payment.jobId, payment.id);
            await this.services.markPaid(payment.jobId, payment.id, session.payment_intent);
            const reconciled = await this.db.servicePayment.findUnique({ where: { id: payment.id } });
            if (!reconciled || !['PAID', 'RELEASED'].includes(reconciled.status))
                throw new ConflictException('Received funds require reconciliation. The booking has not been released.');
            return { outcome: 'PAID' };
        }
        if (session.status !== terminalSessionStatus || session.payment_status !== 'unpaid')
            throw new ConflictException('Payment is still unresolved. The booking remains reserved.');
        const intentId = session.payment_intent;
        if (intentId != null) {
            if (typeof intentId !== 'string' || !intentId.startsWith('pi_') ||
                (eventSession.payment_intent != null && eventSession.payment_intent !== intentId))
                throw new ConflictException('Service payment failure requires reconciliation.');
            let intent: any;
            try { intent = await stripe.paymentIntents.retrieve(intentId); }
            catch { throw new ConflictException('Stripe could not confirm the failed payment. The booking remains reserved.'); }
            if (intent.id !== intentId || intent.amount !== payment.grossPence || intent.currency !== 'gbp' ||
                intent.livemode !== !testMode || intent.amount_received !== 0 ||
                !['canceled', 'requires_payment_method'].includes(intent.status) ||
                (session.status === 'complete' && intent.status === 'requires_payment_method' && !intent.last_payment_error)) {
                throw new ConflictException('Payment is still unresolved. The booking remains reserved.');
            }
        } else if (session.status !== 'expired') {
            throw new ConflictException('Service payment failure requires reconciliation.');
        }
        // A completed async-failure event plus fresh unpaid session/failed intent is
        // required. An open session's retryable card decline never releases capacity.
        return this.db.$transaction(async tx => {
            await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${payment.jobId} FOR UPDATE`);
            const current = await tx.servicePayment.findUnique({ where: { id: payment.id },
                include: { job: { include: { marketplaceBooking: true } } } });
            if (!current || !current.job.marketplaceBooking) throw new ConflictException('Booking state changed during payment reconciliation.');
            if (current.status !== 'PENDING' || current.job.status !== 'ACCEPTED') return { outcome: 'UNCHANGED' };
            assertServiceCheckoutBinding(session, current, testMode);
            await tx.servicePayment.update({ where: { id: current.id }, data: { status: 'FAILED',
                ...(typeof intentId === 'string' ? { stripePaymentIntentId: intentId } : {}) } });
            await tx.serviceJob.update({ where: { id: current.jobId }, data: { status: 'EXPIRED' } });
            await tx.marketplaceBookingEvent.create({ data: { jobId: current.jobId, action: 'EXPIRED' } });
            return { outcome: 'EXPIRED' };
        });
    }

    private async record(tx: Prisma.TransactionClient, id: string, userId?: string) {
        const b = await tx.marketplaceBooking.findUnique({ where: { jobId: id }, include });
        if (!b || (userId && b.job.customerId !== userId && b.job.contractor?.userId !== userId)) throw new NotFoundException('Booking not found.');
        return b;
    }
    private response(b: Awaited<ReturnType<MarketplaceBookingsService['record']>>, userId: string, canPay = true) {
        const status = b.job.status !== 'ACCEPTED' ? b.job.status
            : marketplacePendingBookingStatus(b.job, b) ?? 'STATUS_UNAVAILABLE';
        const split = hasCustomerCharge(b.hold.quotation?.details) ? storedCustomerCharge(b.hold.quotation.snapshot) : null;
        if (split && (split.grossPence!==b.job.agreedAmountPence || split.contractorPence!==b.job.contractorAmountPence ||
            split.platformFeePence!==b.job.platformFeePence)) throw new ConflictException('The stored booking price needs review.');
        const paymentAvailable = !split && canPay && this.sandboxCheckoutEnabled() && b.job.customerId === userId && status === 'AWAITING_PAYMENT' && b.job.expiresAt > new Date();
        return { ...(split ? {customerServiceChargePence:split.customerServiceChargePence,supplierPricePence:split.supplierPricePence} : {}), jobId: b.jobId, status, mode: b.mode, grossPence: b.job.agreedAmountPence,
            platformFeePence: b.job.platformFeePence, providerPence: b.job.contractorAmountPence,
            date: b.hold.serviceDate.toISOString().slice(0, 10), startMinute: b.hold.startMinute, endMinute: b.hold.endMinute,
            deadline: b.job.expiresAt.toISOString(), viewer: b.job.customerId === userId ? 'customer' : 'provider',
            canConfirm: this.config.get('TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED') === 'true' && this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') === 'true' && b.job.contractor?.userId === userId && status === 'AWAITING_PROVIDER' && b.job.expiresAt > new Date(),
            canCancel: b.job.status === 'ACCEPTED' && (!b.job.payment || b.job.payment.status === 'PENDING'),
            paymentAvailable, testMode: this.sandboxCheckoutEnabled(), href: b.job.customerId === userId ? '/services/jobs/' + b.jobId : '/dashboard/service/jobs/' + b.jobId,
            message: status === 'STATUS_UNAVAILABLE' ? 'The booking confirmation needs review. Refresh the booking status or contact support before payment or work.' :
                status === 'AWAITING_PROVIDER' ? 'Your selected provider must confirm this direct booking. No bidding or payment has occurred.' :
                status === 'AWAITING_PAYMENT' ? (paymentAvailable ? 'Sandbox test booking. Use test payment details only. No live payment or real service is authorised.' : 'The provider and price are confirmed. Checkout is not active; do not begin work or pay outside this test flow.') :
                status === 'EXPIRED' ? 'This booking expired without confirmed payment. Check current availability and calculate a new price before booking again.' :
                'View the booking status and history. No competitive quotes are requested.' };
    }
    async get(userId: string, id: string) {
        // Creation flags must not hide existing obligations from their participants.
        return this.db.$transaction(async tx => {
            const permissions = new ServiceCustomerPermissionsService(this.db, this.config);
            const actor = await permissions.job(userId, 'BOOK', id, tx);
            let canPay = !actor.isStaff;
            if (actor.isStaff) {
                // A booking-only staff member may inspect the job without gaining checkout.
                try { await permissions.job(userId, 'PAY', id, tx, actor.customerId); canPay = true; }
                catch (error) { if (!(error instanceof ForbiddenException)) throw error; }
            }
            const booking = await this.record(tx, id, actor.customerId);
            if (actor.isStaff && booking.job.customerId !== actor.customerId) throw new NotFoundException('Booking not found.');
            return this.response(booking, actor.customerId, canPay);
        });
    }
    async purchaseContext(userId: string, query: Record<string, unknown>) {
        if (this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') !== 'true') throw new NotFoundException('Marketplace purchase checks are not available.');
        const permissions = new ServiceCustomerPermissionsService(this.db, this.config);
        const actor = await permissions.runtime(userId, 'BOOK');
        // Auction/retail ownership is currently an account ID, not immutable business
        // provenance. A service-purchase grant must not expose the owner's personal cars.
        if (actor.isStaff) throw new ForbiddenException('Ask the business owner to arrange this purchase-linked service. The vehicle has no verified business assignment.');
        const { customerId } = actor;
        if (Object.keys(query).some(k => !['category', 'listingId', 'sourceAuctionId', 'sourceOfferId'].includes(k)) ||
            !['delivery', 'collection', 'recovery', 'inspection'].includes(String(query.category)))
            throw new BadRequestException('Choose a valid purchase service.');
        let source = purchaseSource(query);
        const listingId = query.listingId;
        if (listingId !== undefined && (typeof listingId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(listingId)))
            throw new BadRequestException('Choose a valid listing.');
        if (!hasPurchaseSource(source)) {
            if (!listingId) throw new BadRequestException('Choose a purchase.');
            const listing = await this.db.listing.findUnique({ where: { id: listingId }, select: {
                auction: { select: { id: true, winnerId: true } },
                offers: { where: { buyerId: customerId, status: 'ACCEPTED' }, select: { id: true }, take: 2 },
            } });
            if (listing?.auction?.winnerId === customerId) source = { sourceAuctionId: listing.auction.id };
            else if (listing?.offers.length === 1) source = { sourceOfferId: listing.offers[0].id };
            else throw new NotFoundException('No eligible purchase was found for this account.');
        }
        const serviceType = query.category === 'inspection' ? 'INSPECTION' : 'DELIVERY';
        const vehicle = await resolveMarketplacePurchase(this.db, customerId, serviceType, source, listingId as string | undefined);
        const existing = await activePurchaseJob(this.db, customerId, serviceType, source);
        if (existing) await permissions.job(userId, 'BOOK', existing.id, undefined, customerId);
        if (!existing) assertServiceAcceptingNewRequests(serviceType);
        return { ...vehicle, existingJob: existing ? { id: existing.id, href: '/services/jobs/' + existing.id } : null };
    }

    async create(userId: string, holdId: string, body: unknown) {
        this.enabled();
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Confirm the vehicle and quoted price.');
        const input = body as Record<string, unknown>;
        if (Object.keys(input).some(k => !['acceptedGrossPence', 'vehicleRegistration', 'vehicleDetails', 'listingId', 'sourceAuctionId', 'sourceOfferId'].includes(k)) || !Number.isSafeInteger(input.acceptedGrossPence))
            throw new BadRequestException('Confirm the vehicle and quoted price.');
        const source = purchaseSource(input);
        const listingId = input.listingId === undefined ? null : input.listingId;
        if (hasPurchaseSource(source) && !listingId) throw new BadRequestException('A purchase booking must retain its selected listing.');
        if (listingId !== null && (typeof listingId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(listingId)))
            throw new BadRequestException('Choose a valid CarMazium listing.');
        const registration = typeof input.vehicleRegistration === 'string' ? input.vehicleRegistration.trim().toUpperCase() : '';
        const vehicleDetails = typeof input.vehicleDetails === 'string' ? input.vehicleDetails.trim() : '';
        if ((!registration && vehicleDetails.length < 5) || registration.length > 15 || (registration && !/^[A-Z0-9 -]{2,15}$/.test(registration)) || vehicleDetails.length > 300)
            throw new BadRequestException('Enter the vehicle registration or sufficient identifying details.');
        const sameVehicle = (vehicle: { registration: string | null; listingId: string | null } | null) =>
            (vehicle?.listingId ?? null) === listingId && (listingId
                ? (!registration || vehicle?.registration === registration.replace(/\s+/g, ''))
                : (vehicle?.registration ?? '') === registration);
        return this.db.$transaction(async tx => {
            const permissions = new ServiceCustomerPermissionsService(this.db, this.config);
            const actor = await permissions.runtime(userId, 'BOOK', tx);
            const customerId = actor.customerId;
            await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'marketplace-booking:' + customerId}, 0))`);
            const original = await tx.marketplaceCapacityHold.findFirst({ where: { id: holdId, quotation: { customerId } }, include: { quotation: true, booking: true } });
            if (!original) throw new NotFoundException('Reservation not found.');
            permissions.assertQuotation(actor, original.quotation);
            if (original.booking) {
                const existing = await this.record(tx, original.booking.jobId, customerId);
                const vehicle = await tx.serviceJobVehicle.findFirst({ where: { jobId: existing.jobId } });
                if (!samePurchaseSource(existing.job, source) || existing.job.agreedAmountPence !== input.acceptedGrossPence || !sameVehicle(vehicle) || existing.job.description !== vehicleDetails)
                    throw new ConflictException('The existing booking has different details.');
                return this.response(existing, customerId, !actor.isStaff);
            }
            // The quotation scopes the service purchase, not the linked vehicle.
            // Existing business-scoped bookings remain readable/idempotent above;
            // new staff links need source provenance that current purchase rows lack.
            if (actor.isStaff && (listingId !== null || hasPurchaseSource(source)))
                throw new ForbiddenException('Ask the business owner to arrange this purchase-linked service. The vehicle has no verified business assignment.');
            await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'service-job:' + customerId}, 0))`);
            const active = await tx.serviceJob.count({ where: { customerId, status: { in: ['OPEN','ACCEPTED','PAID','IN_PROGRESS','COMPLETED','DISPUTED'] } } });
            if (active >= 10) throw new ConflictException('Complete or cancel an existing service booking before creating another.');
            const row = await this.catalogue.lockReservationRevision(tx, original.quotation.revisionId, true, original.quotation.details, original.quotation.snapshot);
            const hold = await tx.marketplaceCapacityHold.findUniqueOrThrow({ where: { id: holdId }, include: { cancellation: true, booking: true, quotation: true } });
            if (hold.booking) {
                const b = await this.record(tx, hold.booking.jobId, customerId);
                const vehicle = await tx.serviceJobVehicle.findFirst({ where: { jobId: b.jobId } });
                if (!samePurchaseSource(b.job, source) || b.job.agreedAmountPence !== input.acceptedGrossPence || !sameVehicle(vehicle) ||
                    b.job.description !== vehicleDetails) throw new ConflictException('The existing booking has different details. Open its booking record.');
                return this.response(b, customerId, !actor.isStaff);
            }
            const now = new Date();
            if (hold.cancellation || hold.expiresAt <= now || hold.quotation.expiresAt <= now) throw new ConflictException('This hold has expired or been released. Calculate a new price.');
            if (row.businessUserId === customerId) throw new ConflictException('You cannot book your own service.');
            const details = hold.quotation.details as Record<string, any>;
            const snapshot = hold.quotation.snapshot as { price: { grossPence: number; platformFeePence: number; contractorPence: number } };
            const price = snapshot.price;
            if (details.precision !== 'ADDRESS_ESTIMATE' || price.grossPence !== input.acceptedGrossPence) throw new ConflictException('Review and accept the address-specific price.');
            await this.reservations.assertConvertibleCapacity(tx, row, hold, now);
            const date = hold.serviceDate.toISOString().slice(0, 10), startsAt = londonMinuteToUtc(date, hold.startMinute)!;
            const capability = await tx.contractorCapability.findUniqueOrThrow({ where: { id: row.capabilityId } });
            const mode = row.configuration.availability!.bookingMode;
            if (hasPurchaseSource(source)) {
                await tx.$queryRaw(Prisma.sql`SELECT id FROM listings WHERE id = ${listingId} FOR UPDATE`);
                if (source.sourceAuctionId) await tx.$queryRaw(Prisma.sql`SELECT id FROM auctions WHERE id = ${source.sourceAuctionId} FOR UPDATE`);
                if (source.sourceOfferId) await tx.$queryRaw(Prisma.sql`SELECT id FROM offers WHERE id = ${source.sourceOfferId} FOR UPDATE`);
                const serviceType = row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY';
                await resolveMarketplacePurchase(tx, customerId, serviceType, source, listingId as string);
                if (await activePurchaseJob(tx, customerId, serviceType, source))
                    throw new ConflictException('This purchase already has a service request. Reopen it from your purchase or Your Bookings.');
            }
            const linkedVehicle = listingId ? (await prepareServiceJobVehicles(tx, customerId, row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY', [{ listingId, registration }]))[0] : null;
            if (linkedVehicle && registration && linkedVehicle.registration !== registration.replace(/\s+/g, ''))
                throw new ConflictException('The listing registration has changed. Reopen the listing before booking.');
            const job = await tx.serviceJob.create({ data: {
                customerId, contractorId: capability.contractorId, serviceType: row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY',
                isRecovery: row.category === 'recovery', status: 'ACCEPTED', title: row.configuration.title,
                description: vehicleDetails, requestedFor: startsAt, ...source,
                expiresAt: new Date(Math.min(startsAt.getTime(), now.getTime() + (mode === 'INSTANT' ? 3600000 : 86400000))),
                acceptedAt: mode === 'INSTANT' ? now : null, agreedAmountPence: price.grossPence,
                platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: price.platformFeePence, contractorAmountPence: price.contractorPence,
                workPostcodeArea: postcodeArea(details.collectionPostcode),
                ...(row.category === 'inspection' ? { servicePostcode: details.collectionPostcode, serviceAddress: details.collectionAddress } :
                    { pickupPostcode: details.collectionPostcode, pickupAddress: details.collectionAddress, deliveryPostcode: details.destinationPostcode, deliveryAddress: details.destinationAddress }),
                vehicles: { create: { ...(linkedVehicle ?? { registration: registration || null }), notes: [details.vehicleType, details.vehicleCondition, vehicleDetails].filter(Boolean).join(' · ') } },
            } });
            await tx.marketplaceBooking.create({ data: { jobId: job.id, holdId, mode, createdAt: now, completionPolicyVersion: 1 } });
            await tx.marketplaceBookingEvent.create({ data: { jobId: job.id, actorUserId: userId, action: mode === 'INSTANT' ? 'CONFIRMED' : 'REQUESTED' } });
            await permissions.audit(tx, actor, 'BOOKING_CREATED', job.id);
            return this.response(await this.record(tx, job.id, customerId), customerId, !actor.isStaff);
        });
    }
    async act(userId: string, id: string, action: unknown) {
        if (!['CONFIRM', 'CANCEL', 'DECLINE'].includes(action as string)) throw new BadRequestException('Choose a valid booking action.');
        if (action !== 'CONFIRM') return this.cancel(userId, id, action as 'CANCEL' | 'DECLINE');
        this.enabled();
        return this.db.$transaction(async tx => {
            let b = await this.record(tx, id, userId);
            const provider = b.job.contractor!.userId;
            if (userId !== provider) throw new NotFoundException('Booking not found.');
            // Match hold/booking/legacy capacity lock order: capability, then job.
            await tx.$queryRaw(Prisma.sql`SELECT id FROM contractor_capabilities WHERE id = ${b.hold.quotation.revision.capabilityId} FOR UPDATE`);
            await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${id} FOR UPDATE`);
            b = await this.record(tx, id, userId);
            if (b.job.status !== 'ACCEPTED' || b.job.payment) throw new ConflictException('This booking requires its current payment or dispute process.');
            const now = new Date();
            if (b.events[0]?.action === 'CONFIRMED') return this.response(b, userId);
            if (b.job.expiresAt <= now) throw new ConflictException('The confirmation deadline has passed.');
            await assertMarketplaceJobPurchase(tx, b.job);
            const row = await this.catalogue.lockExistingBookingRevision(tx, b.hold.quotation.revisionId, provider);
            const date = b.hold.serviceDate.toISOString().slice(0, 10);
            if (!reservationWindows(row.configuration, date, row.verificationExpiresAt!, now).some(w => w.startMinute === b.hold.startMinute && w.endMinute === b.hold.endMinute))
                throw new ConflictException('Service-date eligibility is no longer valid.');
            await tx.serviceJob.update({ where: { id }, data: { acceptedAt: now, expiresAt: new Date(Math.min(b.job.requestedFor!.getTime(), now.getTime() + 3600000)) } });
            await tx.marketplaceBookingEvent.create({ data: { jobId: id, actorUserId: userId, action: 'CONFIRMED' } });
            return this.response(await this.record(tx, id, userId), userId);
        });
    }

    private async cancel(userId: string, id: string, action: 'CANCEL' | 'DECLINE') {
        const permissions = new ServiceCustomerPermissionsService(this.db, this.config);
        const actor = await permissions.job(userId, 'BOOK', id);
        const customerId = actor.customerId;
        let before = await this.record(this.db, id, customerId);
        if (actor.isStaff && before.job.customerId !== customerId) throw new NotFoundException('Booking not found.');
        if (action === 'DECLINE' && before.job.contractor?.userId !== userId) throw new NotFoundException('Booking not found.');
        if (before.job.status === 'CANCELLED') return this.response(before, customerId, !actor.isStaff);
        if (before.job.status !== 'ACCEPTED' || (before.job.payment && before.job.payment.status !== 'PENDING'))
            throw new ConflictException('This booking requires its current payment or dispute process.');
        if (before.job.payment?.status === 'PENDING' && !before.job.payment.stripeCheckoutSessionId) {
            await this.services.recoverDirectBookingCheckoutSession(id);
            before = await this.record(this.db, id, customerId);
            if (before.job.status === 'CANCELLED') return this.response(before, customerId, !actor.isStaff);
            if (before.job.status !== 'ACCEPTED' || before.job.payment?.status !== 'PENDING')
                throw new ConflictException('Payment or booking state changed. Refresh before cancelling.');
        }
        const payment = before.job.payment;
        if (payment) {
            if (!payment.stripeCheckoutSessionId) throw new ConflictException('Checkout creation is in progress. Try again shortly.');
            // Never hold a database lock across Stripe calls. The transaction below
            // rechecks the payment/session after Stripe has confirmed it cannot pay.
            const stripe = await this.payments.getStripeClient();
            const session = await stripe.checkout.sessions.retrieve(payment.stripeCheckoutSessionId);
            if (session.id !== payment.stripeCheckoutSessionId) throw new ConflictException('Unable to verify this checkout.');
            if (session.payment_status === 'paid') {
                await this.payments.validateServiceCheckoutReceipt(session, id, payment.id);
                await this.services.markPaid(id, payment.id, typeof session.payment_intent === 'string' ? session.payment_intent : null);
                throw new ConflictException('Payment was received. Refresh the booking and use the paid cancellation or dispute process.');
            }
            if (session.status === 'open') {
                await permissions.job(userId, 'BOOK', id, undefined, customerId);
                const expired = await stripe.checkout.sessions.expire(session.id);
                if (expired.id !== session.id || expired.status !== 'expired') throw new ConflictException('Payment is processing. Please wait for confirmation.');
            } else if (session.status !== 'expired') throw new ConflictException('Payment is processing. Please wait for confirmation.');
        }
        return this.db.$transaction(async tx => {
            const currentActor = await permissions.job(userId, 'BOOK', id, tx, customerId);
            await tx.$queryRaw(Prisma.sql`SELECT id FROM contractor_capabilities WHERE id = ${before.hold.quotation.revision.capabilityId} FOR UPDATE`);
            await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${id} FOR UPDATE`);
            const current = await this.record(tx, id, customerId);
            if (current.job.status === 'CANCELLED') return this.response(current, customerId, !actor.isStaff);
            if (current.job.status !== 'ACCEPTED' || current.job.payment?.id !== payment?.id ||
                (current.job.payment && (current.job.payment.status !== 'PENDING' ||
                    current.job.payment.stripeCheckoutSessionId !== payment?.stripeCheckoutSessionId)))
                throw new ConflictException('Payment or booking state changed. Refresh before cancelling.');
            await tx.serviceJob.update({ where: { id }, data: {
                status: 'CANCELLED', cancelledAt: new Date(),
                cancelReason: action === 'DECLINE' ? 'Selected provider declined the direct booking.' : 'Direct booking cancelled before payment.',
            } });
            if (payment) await tx.servicePayment.update({ where: { id: payment.id }, data: { status: 'FAILED' } });
            await tx.marketplaceBookingEvent.create({ data: { jobId: id, actorUserId: userId, action: action === 'DECLINE' ? 'DECLINED' : 'CANCELLED' } });
            await permissions.audit(tx, currentActor, 'BOOKING_CANCELLED', id);
            return this.response(await this.record(tx, id, customerId), customerId, !actor.isStaff);
        });
    }
    @Cron('*/5 * * * *')
    async expireUnpaid() {
        const candidates = await this.db.marketplaceBooking.findMany({ where: { job: { status: 'ACCEPTED', expiresAt: { lte: new Date() }, payment: null } }, select: { jobId: true }, take: 100 });
        let count = 0;
        for (const b of candidates) count += await this.db.$transaction(async tx => {
            await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${b.jobId} FOR UPDATE`);
            const changed = await tx.serviceJob.updateMany({ where: { id: b.jobId, status: 'ACCEPTED', expiresAt: { lte: new Date() }, payment: null }, data: { status: 'EXPIRED' } });
            if (changed.count) await tx.marketplaceBookingEvent.create({ data: { jobId: b.jobId, action: 'EXPIRED' } });
            return changed.count;
        });
        return count;
    }
}
