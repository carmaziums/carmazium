import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogueRow, MarketplaceCatalogueService } from './marketplace-catalogue.service';
import { fitsReservationDuration, londonMinuteToUtc, requireReservationDate, reservationWindows } from './marketplace-reservation-calendar';

@Injectable()
export class MarketplaceReservationsService {
    constructor(private readonly db: PrismaService, private readonly config: ConfigService, private readonly catalogue: MarketplaceCatalogueService) {}
    private enabled() {
        if (this.config.get('TRADEXCHANGE_CAPACITY_HOLDS_ENABLED') !== 'true' || this.config.get('TRADEXCHANGE_MARKETPLACE_ENABLED') !== 'true')
            throw new NotFoundException('Service reservations are not available.');
    }
    private async quotation(tx: Prisma.TransactionClient, customerId: string, id: string) {
        const quote = await tx.marketplaceQuotationSnapshot.findFirst({ where: { id, customerId } });
        if (!quote) throw new NotFoundException('Quotation not found.');
        return quote;
    }
    private validateQuote(quote: { expiresAt: Date; details: Prisma.JsonValue }, now: Date) {
        if (quote.expiresAt <= now) throw new ConflictException('This price has expired. Calculate a new quotation.');
        const details = quote.details as Record<string, unknown>;
        if (details.precision !== 'ADDRESS_ESTIMATE') throw new ConflictException('Confirm the full service addresses and calculate a new quotation first.');
    }
    private async occupied(tx: Prisma.TransactionClient, row: CatalogueRow, date: string, now: Date) {
        // All transport categories share one capability and its daily capacity.
        const holds = await tx.marketplaceCapacityHold.findMany({
            where: { serviceDate: new Date(date), expiresAt: { gt: now }, cancellation: null, booking: null,
                quotation: { revision: { capabilityId: row.capabilityId } } },
            select: { id: true, capacityLimit: true, quotation: { select: { customerId: true } } },
        });
        const start = londonMinuteToUtc(date, 0)!, end = londonMinuteToUtc(date, 1440)!;
        const legacy = await tx.serviceJob.findMany({
            where: { contractor: { capabilities: { some: { id: row.capabilityId } } },
                serviceType: row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY',
                status: { in: ['ACCEPTED', 'PAID', 'IN_PROGRESS', 'DISPUTED'] },
                OR: [{ requestedFor: null }, { requestedFor: { gte: start, lt: end } }] },
            select: { requestedFor: true },
        });
        return { holds, count: holds.length + legacy.length, unscheduled: legacy.some(j => !j.requestedFor) };
    }
    private async options(tx: Prisma.TransactionClient, row: CatalogueRow, date: string, now: Date) {
        const busy = await this.occupied(tx, row, date, now);
        const windows = reservationWindows(row.configuration, date, row.verificationExpiresAt!, now).map(w => ({
            ...w, remaining: busy.unscheduled ? 0 : Math.max(0, Math.min(w.capacity, ...busy.holds.map(h => h.capacityLimit)) - busy.count),
        }));
        return { windows, busy };
    }
    async assertConvertibleCapacity(tx: Prisma.TransactionClient, row: CatalogueRow, hold: { id: string; serviceDate: Date; startMinute: number; endMinute: number; quotation: { details: unknown } }, now: Date) {
        const date = hold.serviceDate.toISOString().slice(0, 10);
        const { windows, busy } = await this.options(tx, row, date, now);
        const window = windows.find(w => w.startMinute === hold.startMinute && w.endMinute === hold.endMinute);
        if (!window || busy.unscheduled || !busy.holds.some(h => h.id === hold.id) ||
            busy.count > Math.min(window.capacity, ...busy.holds.map(h => h.capacityLimit)))
            throw new ConflictException('Capacity changed. Choose another service date.');
        if (row.category === 'inspection') {
            const details = hold.quotation?.details as { packageId?: unknown } | null | undefined;
            const pack = typeof details?.packageId === 'string' && row.configuration.inspectionPackages.find(p => p.id === details.packageId);
            if (!pack || pack.durationMinutes < 1 || !fitsReservationDuration(window, pack.durationMinutes))
                throw new ConflictException('This inspection does not fit the service window. Calculate a new quotation.');
        }
    }
    async availability(userId: string, id: string, dateInput: unknown) {
        this.enabled();
        const date = requireReservationDate(dateInput);
        return this.db.$transaction(async tx => {
            const permissions = new ServiceCustomerPermissionsService(this.db, this.config);
            const actor = await permissions.runtime(userId, 'BOOK', tx);
            const customerId = actor.customerId;
            const quote = await this.quotation(tx, customerId, id);
            permissions.assertQuotation(actor, quote);
            const row = await this.catalogue.lockReservationRevision(tx, quote.revisionId, false, quote.details, quote.snapshot);
            const now = new Date(); this.validateQuote(quote, now);
            const { windows } = await this.options(tx, row, date, now);
            const packageId = (quote.details as Record<string, unknown>).packageId;
            const pack = row.configuration.inspectionPackages.find(p => p.id === packageId);
            const availableWindows = row.category === 'inspection'
                ? windows.filter(w => pack && fitsReservationDuration(w, pack.durationMinutes)) : windows;
            return { date, timeZone: 'Europe/London', windows: availableWindows, bookingMode: row.configuration.availability!.bookingMode,
                bookingAvailable: false, message: 'Availability is checked again when capacity is held. A hold is not a confirmed booking.' };
        });
    }
    async reserve(userId: string, id: string, input: unknown) {
        this.enabled();
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new BadRequestException('Choose a service window and accept the quoted price.');
        const b = input as Record<string, unknown>;
        if (Object.keys(b).some(k => !['date', 'startMinute', 'endMinute', 'acceptedGrossPence'].includes(k)) ||
            !Number.isInteger(b.startMinute) || !Number.isInteger(b.endMinute) || !Number.isSafeInteger(b.acceptedGrossPence))
            throw new BadRequestException('Choose a service window and accept the quoted price.');
        const date = requireReservationDate(b.date);
        return this.db.$transaction(async tx => {
            const permissions = new ServiceCustomerPermissionsService(this.db, this.config);
            const actor = await permissions.runtime(userId, 'BOOK', tx);
            const customerId = actor.customerId;
            const quote = await this.quotation(tx, customerId, id);
            permissions.assertQuotation(actor, quote);
            const row = await this.catalogue.lockReservationRevision(tx, quote.revisionId, true, quote.details, quote.snapshot);
            const now = new Date(); this.validateQuote(quote, now);
            if (row.businessUserId === customerId) throw new ConflictException('You cannot reserve your own service.');
            const snapshot = quote.snapshot as { price?: { grossPence?: number } };
            if (snapshot.price?.grossPence !== b.acceptedGrossPence) throw new ConflictException('Review and accept the current quoted total.');
            const validWindows = reservationWindows(row.configuration, date, row.verificationExpiresAt!, now);
            const chosen = validWindows.find(w => w.startMinute === b.startMinute && w.endMinute === b.endMinute);
            if (!chosen) throw new ConflictException('This service window is no longer eligible.');
            if (row.category === 'inspection') {
                const details = quote.details as Record<string, unknown>;
                const pack = row.configuration.inspectionPackages.find(p => p.id === details.packageId);
                if (!pack || !fitsReservationDuration(chosen, pack.durationMinutes)) throw new ConflictException('This inspection does not fit the service window.');
            }
            const existing = await tx.marketplaceCapacityHold.findUnique({ where: { quotationId: id }, include: { cancellation: true, booking: true } });
            if (existing?.booking) throw new ConflictException('This hold has already become a direct booking. Open your booking history.');
            if (existing) {
                if (!existing.cancellation && existing.expiresAt > now && existing.serviceDate.toISOString().slice(0, 10) === date &&
                    existing.startMinute === b.startMinute && existing.endMinute === b.endMinute) return this.response(existing);
                throw new ConflictException('This quotation already has a different, cancelled or expired hold. Calculate a new quotation.');
            }
            const { windows, busy } = await this.options(tx, row, date, now);
            if (busy.holds.some(h => h.quotation.customerId === customerId)) throw new ConflictException('You already have a hold with this provider on this date.');
            const window = windows.find(w => w.startMinute === b.startMinute && w.endMinute === b.endMinute);
            if (!window || window.remaining < 1) throw new ConflictException('This service window is no longer available. Choose another date.');
            const hold = await tx.marketplaceCapacityHold.create({ data: {
                quotationId: id, serviceDate: new Date(date), startMinute: window.startMinute, endMinute: window.endMinute,
                capacityLimit: window.capacity, expiresAt: new Date(Math.min(quote.expiresAt.getTime(), now.getTime() + 10 * 60_000)), createdAt: now,
            } });
            await permissions.audit(tx, actor, 'CAPACITY_HELD', hold.id);
            return this.response(hold);
        });
    }
    private response(hold: { id: string; quotationId: string; serviceDate: Date; startMinute: number; endMinute: number; expiresAt: Date }) {
        return { id: hold.id, quotationId: hold.quotationId, date: hold.serviceDate.toISOString().slice(0, 10),
            startMinute: hold.startMinute, endMinute: hold.endMinute, expiresAt: hold.expiresAt.toISOString(),
            status: 'HELD', bookingAvailable: this.config.get('TRADEXCHANGE_DIRECT_BOOKINGS_ENABLED') === 'true', paymentAvailable: false,
            message: 'Capacity is held temporarily. This is not a confirmed booking and no payment has been taken.' };
    }
    async cancel(userId: string, id: string) {
        this.enabled();
        return this.db.$transaction(async tx => {
            const permissions = new ServiceCustomerPermissionsService(this.db, this.config);
            const actor = await permissions.runtime(userId, 'BOOK', tx);
            const customerId = actor.customerId;
            const hold = await tx.marketplaceCapacityHold.findFirst({ where: { id, quotation: { customerId } } });
            if (!hold) throw new NotFoundException('Reservation not found.');
            permissions.assertQuotation(actor, await this.quotation(tx, customerId, hold.quotationId));
            if (await tx.marketplaceBooking.findUnique({ where: { holdId: id } })) throw new ConflictException('This hold is a booking. Cancel it from the booking details.');
            // Cancellation is always allowed for the owner, even after publication/insurance changes.
            await tx.$queryRaw(Prisma.sql`SELECT c.id FROM contractor_capabilities c
                JOIN service_offering_revisions r ON r."capabilityId" = c.id
                JOIN marketplace_quotation_snapshots q ON q."revisionId" = r.id
                WHERE q.id = ${hold.quotationId} FOR UPDATE OF c`);
            if (await tx.marketplaceBooking.findUnique({ where: { holdId: id } })) throw new ConflictException('This hold is a booking. Cancel it from the booking details.');
            await tx.marketplaceCapacityCancellation.createMany({ data: [{ holdId: id }], skipDuplicates: true });
            await permissions.audit(tx, actor, 'CAPACITY_CANCELLED', id);
            return { id, status: 'CANCELLED', bookingAvailable: false, paymentAvailable: false };
        });
    }
}
