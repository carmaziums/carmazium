import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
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
    private async record(tx: Prisma.TransactionClient, id: string, userId?: string) {
        const b = await tx.marketplaceBooking.findUnique({ where: { jobId: id }, include });
        if (!b || (userId && b.job.customerId !== userId && b.job.contractor?.userId !== userId)) throw new NotFoundException('Booking not found.');
        return b;
    }
    private response(b: Awaited<ReturnType<MarketplaceBookingsService['record']>>, userId: string) {
        const action = b.events[0]?.action;
        const status = b.job.status !== 'ACCEPTED' ? b.job.status : action === 'REQUESTED' ? 'AWAITING_PROVIDER' : 'AWAITING_PAYMENT';
        return { jobId: b.jobId, status, mode: b.mode, grossPence: b.job.agreedAmountPence,
            platformFeePence: b.job.platformFeePence, providerPence: b.job.contractorAmountPence,
            date: b.hold.serviceDate.toISOString().slice(0, 10), startMinute: b.hold.startMinute, endMinute: b.hold.endMinute,
            deadline: b.job.expiresAt.toISOString(), viewer: b.job.customerId === userId ? 'customer' : 'provider',
            canConfirm: this.config.get('TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED') === 'true' && this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') === 'true' && b.job.contractor?.userId === userId && status === 'AWAITING_PROVIDER' && b.job.expiresAt > new Date(),
            canCancel: b.job.status === 'ACCEPTED' && (!b.job.payment || b.job.payment.status === 'PENDING'),
            paymentAvailable: false, href: b.job.customerId === userId ? '/services/jobs/' + b.jobId : '/dashboard/service/jobs/' + b.jobId,
            message: status === 'AWAITING_PROVIDER' ? 'Your selected provider must confirm this direct booking. No bidding or payment has occurred.' :
                status === 'AWAITING_PAYMENT' ? 'The provider and price are confirmed. Checkout is not active; do not begin work or pay outside this test flow.' :
                'View the booking status and history. No competitive quotes are requested.' };
    }
    async get(userId: string, id: string) {
        // Creation flags must not hide existing obligations from their participants.
        return this.db.$transaction(async tx => this.response(await this.record(tx, id, userId), userId));
    }
    async create(customerId: string, holdId: string, body: unknown) {
        this.enabled();
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Confirm the vehicle and quoted price.');
        const input = body as Record<string, unknown>;
        if (Object.keys(input).some(k => !['acceptedGrossPence', 'vehicleRegistration', 'vehicleDetails'].includes(k)) || !Number.isSafeInteger(input.acceptedGrossPence))
            throw new BadRequestException('Confirm the vehicle and quoted price.');
        const registration = typeof input.vehicleRegistration === 'string' ? input.vehicleRegistration.trim().toUpperCase() : '';
        const vehicleDetails = typeof input.vehicleDetails === 'string' ? input.vehicleDetails.trim() : '';
        if ((!registration && vehicleDetails.length < 5) || registration.length > 15 || (registration && !/^[A-Z0-9 -]{2,15}$/.test(registration)) || vehicleDetails.length > 300)
            throw new BadRequestException('Enter the vehicle registration or sufficient identifying details.');
        return this.db.$transaction(async tx => {
            await tx.$queryRaw(Prisma.sql`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'marketplace-booking:' + customerId}, 0))`);
            const original = await tx.marketplaceCapacityHold.findFirst({ where: { id: holdId, quotation: { customerId } }, include: { quotation: true, booking: true } });
            if (!original) throw new NotFoundException('Reservation not found.');
            if (original.booking) {
                const existing = await this.record(tx, original.booking.jobId, customerId);
                const vehicle = await tx.serviceJobVehicle.findFirst({ where: { jobId: existing.jobId } });
                if (existing.job.agreedAmountPence !== input.acceptedGrossPence || (vehicle?.registration ?? '') !== registration || existing.job.description !== vehicleDetails)
                    throw new ConflictException('The existing booking has different details.');
                return this.response(existing, customerId);
            }
            const active = await tx.serviceJob.count({ where: { customerId, status: { in: ['OPEN','ACCEPTED','PAID','IN_PROGRESS','COMPLETED','DISPUTED'] } } });
            if (active >= 10) throw new ConflictException('Complete or cancel an existing service booking before creating another.');
            const row = await this.catalogue.lockReservationRevision(tx, original.quotation.revisionId, true);
            const hold = await tx.marketplaceCapacityHold.findUniqueOrThrow({ where: { id: holdId }, include: { cancellation: true, booking: true, quotation: true } });
            if (hold.booking) {
                const b = await this.record(tx, hold.booking.jobId, customerId);
                const vehicle = await tx.serviceJobVehicle.findFirst({ where: { jobId: b.jobId } });
                if (b.job.agreedAmountPence !== input.acceptedGrossPence || (vehicle?.registration ?? '') !== registration ||
                    b.job.description !== vehicleDetails) throw new ConflictException('The existing booking has different details. Open its booking record.');
                return this.response(b, customerId);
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
            const job = await tx.serviceJob.create({ data: {
                customerId, contractorId: capability.contractorId, serviceType: row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY',
                isRecovery: row.category === 'recovery', status: 'ACCEPTED', title: row.configuration.title,
                description: vehicleDetails, requestedFor: startsAt,
                expiresAt: new Date(Math.min(startsAt.getTime(), now.getTime() + (mode === 'INSTANT' ? 3600000 : 86400000))),
                acceptedAt: mode === 'INSTANT' ? now : null, agreedAmountPence: price.grossPence,
                platformFeeRate: new Prisma.Decimal('0.09'), platformFeePence: price.platformFeePence, contractorAmountPence: price.contractorPence,
                workPostcodeArea: postcodeArea(details.collectionPostcode),
                ...(row.category === 'inspection' ? { servicePostcode: details.collectionPostcode, serviceAddress: details.collectionAddress } :
                    { pickupPostcode: details.collectionPostcode, pickupAddress: details.collectionAddress, deliveryPostcode: details.destinationPostcode, deliveryAddress: details.destinationAddress }),
                vehicles: { create: { registration: registration || null, notes: [details.vehicleType, details.vehicleCondition, vehicleDetails].filter(Boolean).join(' · ') } },
            } });
            await tx.marketplaceBooking.create({ data: { jobId: job.id, holdId, mode, createdAt: now } });
            await tx.marketplaceBookingEvent.create({ data: { jobId: job.id, actorUserId: customerId, action: mode === 'INSTANT' ? 'CONFIRMED' : 'REQUESTED' } });
            return this.response(await this.record(tx, job.id, customerId), customerId);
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
        const before = await this.record(this.db, id, userId);
        if (action === 'DECLINE' && before.job.contractor?.userId !== userId) throw new NotFoundException('Booking not found.');
        if (before.job.status === 'CANCELLED') return this.response(before, userId);
        if (before.job.status !== 'ACCEPTED' || (before.job.payment && before.job.payment.status !== 'PENDING'))
            throw new ConflictException('This booking requires its current payment or dispute process.');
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
                const expired = await stripe.checkout.sessions.expire(session.id);
                if (expired.id !== session.id || expired.status !== 'expired') throw new ConflictException('Payment is processing. Please wait for confirmation.');
            } else if (session.status !== 'expired') throw new ConflictException('Payment is processing. Please wait for confirmation.');
        }
        return this.db.$transaction(async tx => {
            await tx.$queryRaw(Prisma.sql`SELECT id FROM contractor_capabilities WHERE id = ${before.hold.quotation.revision.capabilityId} FOR UPDATE`);
            await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${id} FOR UPDATE`);
            const current = await this.record(tx, id, userId);
            if (current.job.status === 'CANCELLED') return this.response(current, userId);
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
            return this.response(await this.record(tx, id, userId), userId);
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
