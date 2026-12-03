import { ServiceJobStatus, ServicePaymentStatus } from '@prisma/client';
import { ACCEPTED_PAYMENT_TIMEOUT_MINUTES, ServicesLifecycleService } from './services-lifecycle.service';

describe('ServicesLifecycleService TradeXchange unpaid acceptance timeout', () => {
    let prisma: any;
    let services: any;
    let payments: any;
    let notifications: any;
    let stripe: any;
    let lifecycle: ServicesLifecycleService;

    const candidate = () => ({
        id: 'payment-1',
        jobId: 'job-1',
        customerId: 'customer-1',
        contractorId: 'contractor-1',
        status: ServicePaymentStatus.PENDING,
        stripeCheckoutSessionId: 'cs_1',
        job: {
            id: 'job-1',
            title: 'Move BMW',
            status: ServiceJobStatus.ACCEPTED,
            acceptedAt: new Date(Date.now() - (ACCEPTED_PAYMENT_TIMEOUT_MINUTES + 5) * 60_000),
            expiresAt: new Date(Date.now() + 2 * 3_600_000),
            contractorId: 'contractor-1',
        },
    });

    beforeEach(() => {
        stripe = {
            checkout: {
                sessions: {
                    retrieve: jest.fn(),
                    expire: jest.fn().mockResolvedValue({ status: 'expired' }),
                },
            },
        };
        services = {
            markPaid: jest.fn().mockResolvedValue(undefined),
            expireOpenJobs: jest.fn().mockResolvedValue(0),
            autoConfirmCompleted: jest.fn().mockResolvedValue(0),
        };
        payments = { validateServiceCheckoutReceipt: jest.fn().mockResolvedValue(undefined), getStripeClient: jest.fn().mockResolvedValue(stripe) };
        notifications = { create: jest.fn().mockResolvedValue({}) };
        prisma = {
            servicePayment: {
                findMany: jest.fn(),
                findUnique: jest.fn().mockImplementation(async () => candidate()),
                delete: jest.fn().mockResolvedValue({}),
                update: jest.fn().mockResolvedValue({}),
            },
            marketplaceBookingEvent: { create: jest.fn().mockResolvedValue({}) },
            serviceJob: { update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            serviceQuote: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
            contractorProfile: {
                findUnique: jest.fn().mockResolvedValue({ userId: 'provider-user' }),
            },
            contractorCapability: {
                findMany: jest.fn().mockResolvedValue([]),
                updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            },
            $transaction: jest.fn().mockImplementation(async (ops: any) => typeof ops === 'function' ? ops(prisma) : Promise.all(ops)),
        };
        lifecycle = new ServicesLifecycleService(services, prisma, payments, notifications);
    });

    it('expires an unpaid open Stripe session and safely reopens the job', async () => {
        prisma.servicePayment.findMany.mockResolvedValue([candidate()]);
        stripe.checkout.sessions.retrieve.mockResolvedValue({
            id: 'cs_1',
            status: 'open',
            payment_status: 'unpaid',
            payment_intent: null,
        });

        const reopened = await lifecycle.expireUnpaidAcceptedJobs();

        expect(reopened).toBe(1);
        expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_1');
        expect(prisma.serviceJob.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'job-1' },
            data: expect.objectContaining({
                status: ServiceJobStatus.OPEN,
                acceptedQuoteId: null,
                contractorId: null,
                acceptedAt: null,
            }),
        }));
        expect(prisma.serviceQuote.updateMany).toHaveBeenCalledTimes(2);
        expect(prisma.servicePayment.delete).toHaveBeenCalledWith({ where: { id: 'payment-1' } });
        expect(notifications.create).toHaveBeenCalledTimes(2);
    });

    it('finishes the paid transition instead of reopening when Stripe already received payment', async () => {
        prisma.servicePayment.findMany.mockResolvedValue([candidate()]);
        stripe.checkout.sessions.retrieve.mockResolvedValue({
            id: 'cs_1',
            status: 'complete',
            payment_status: 'paid',
            payment_intent: 'pi_1',
        });

        const reopened = await lifecycle.expireUnpaidAcceptedJobs();

        expect(reopened).toBe(0);
        expect(services.markPaid).toHaveBeenCalledWith('job-1', 'payment-1', 'pi_1');
        expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.servicePayment.delete).not.toHaveBeenCalled();
    });

    it('retains the booking and payment when a paid receipt fails validation', async () => {
        prisma.servicePayment.findMany.mockResolvedValue([candidate()]);
        stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_1', status: 'complete', payment_status: 'paid', payment_intent: 'pi_1' });
        payments.validateServiceCheckoutReceipt.mockRejectedValue(new Error('receipt mismatch'));
        expect(await lifecycle.expireUnpaidAcceptedJobs()).toBe(0);
        expect(payments.validateServiceCheckoutReceipt).toHaveBeenCalledWith(expect.any(Object), 'job-1', 'payment-1');
        expect(services.markPaid).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
    });

    it('leaves the job locked when Stripe state cannot be confirmed', async () => {
        prisma.servicePayment.findMany.mockResolvedValue([candidate()]);
        stripe.checkout.sessions.retrieve.mockRejectedValue(new Error('temporary Stripe error'));

        const reopened = await lifecycle.expireUnpaidAcceptedJobs();

        expect(reopened).toBe(0);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.servicePayment.delete).not.toHaveBeenCalled();
    });


    it('returns an expired verified provider to pending re-verification and notifies once', async () => {
        prisma.contractorCapability.findMany.mockResolvedValue([{
            id: 'cap-1',
            status: 'APPROVED',
            verificationStatus: 'VERIFIED',
            verificationExpiresAt: new Date(Date.now() - 60_000),
            verificationReminder30SentAt: null,
            verificationReminder7SentAt: null,
            contractor: { user: { id: 'provider-user' } },
        }]);

        const result = await lifecycle.maintainCapabilityVerification();

        expect(result).toEqual({ expired: 1, reminded: 0 });
        expect(prisma.contractorCapability.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                id: 'cap-1',
                status: 'APPROVED',
                verificationStatus: 'VERIFIED',
            }),
            data: expect.objectContaining({
                status: 'PENDING',
                verificationStatus: 'REVERIFICATION_REQUIRED',
                verificationCompletedAt: null,
            }),
        }));
        expect(notifications.create).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'provider-user',
            actionType: 'REVERIFICATION_REQUIRED',
        }));
    });

    it('sends the 30-day verification reminder only when not previously sent', async () => {
        prisma.contractorCapability.findMany.mockResolvedValue([{
            id: 'cap-1',
            status: 'APPROVED',
            verificationStatus: 'VERIFIED',
            verificationExpiresAt: new Date(Date.now() + 20 * 86_400_000),
            verificationReminder30SentAt: null,
            verificationReminder7SentAt: null,
            contractor: { user: { id: 'provider-user' } },
        }]);

        const result = await lifecycle.maintainCapabilityVerification();

        expect(result).toEqual({ expired: 0, reminded: 1 });
        expect(prisma.contractorCapability.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ verificationReminder30SentAt: expect.any(Date) }),
        }));
        expect(notifications.create).toHaveBeenCalledWith(expect.objectContaining({
            actionType: 'VERIFICATION_EXPIRING_30_DAYS',
        }));
    });

    it('sends the 7-day reminder and marks the 30-day reminder as covered', async () => {
        prisma.contractorCapability.findMany.mockResolvedValue([{
            id: 'cap-1',
            status: 'APPROVED',
            verificationStatus: 'VERIFIED',
            verificationExpiresAt: new Date(Date.now() + 5 * 86_400_000),
            verificationReminder30SentAt: null,
            verificationReminder7SentAt: null,
            contractor: { user: { id: 'provider-user' } },
        }]);

        const result = await lifecycle.maintainCapabilityVerification();

        expect(result).toEqual({ expired: 0, reminded: 1 });
        expect(prisma.contractorCapability.updateMany).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                verificationReminder7SentAt: expect.any(Date),
                verificationReminder30SentAt: expect.any(Date),
            }),
        }));
        expect(notifications.create).toHaveBeenCalledWith(expect.objectContaining({
            actionType: 'VERIFICATION_EXPIRING_7_DAYS',
        }));
    });

    describe('direct-booking checkout expiry', () => {
        beforeEach(() => {
            const payment = candidate();
            payment.job.expiresAt = new Date(Date.now() - 1000);
            (payment.job as any).marketplaceBooking = { jobId: payment.jobId };
            prisma.servicePayment.findMany.mockResolvedValue([payment]);
            stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_1', status: 'open', payment_status: 'unpaid' });
        });

        it('expires without reopening bidding, deleting money history or clearing the agreed price', async () => {
            expect(await lifecycle.expireUnpaidAcceptedJobs()).toBe(1);
            expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_1');
            expect(prisma.serviceJob.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
                where: expect.objectContaining({ id: 'job-1', status: 'ACCEPTED', expiresAt: expect.any(Object) }),
                data: { status: 'EXPIRED' },
            }));
            expect(prisma.servicePayment.update).toHaveBeenCalledWith({ where: { id: 'payment-1' }, data: { status: 'FAILED' } });
            expect(prisma.marketplaceBookingEvent.create).toHaveBeenCalledWith({ data: { jobId: 'job-1', action: 'EXPIRED' } });
            expect(prisma.serviceJob.update).not.toHaveBeenCalled();
            expect(prisma.serviceQuote.updateMany).not.toHaveBeenCalled();
            expect(prisma.servicePayment.delete).not.toHaveBeenCalled();
            expect(notifications.create).toHaveBeenCalledTimes(2);
            expect(notifications.create.mock.calls.map((c: any) => c[0].message).join(' ')).not.toMatch(/quote|bid|reopen/i);
        });

        it('uses the direct booking deadline rather than the legacy one-hour cutoff', async () => {
            await lifecycle.expireUnpaidAcceptedJobs();
            expect(prisma.servicePayment.findMany).toHaveBeenCalledWith(expect.objectContaining({
                where: expect.objectContaining({ job: {
                    status: 'ACCEPTED',
                    OR: [
                        { marketplaceBooking: null, acceptedAt: { lt: expect.any(Date) } },
                        { marketplaceBooking: { isNot: null }, expiresAt: { lte: expect.any(Date) } },
                    ],
                } }),
            }));
        });

        it.each(['remote-error', 'processing', 'unknown', 'missing-session'])('retains capacity and records for %s', async (state) => {
            if (state === 'remote-error') stripe.checkout.sessions.retrieve.mockRejectedValue(new Error('offline'));
            if (state === 'processing') stripe.checkout.sessions.retrieve.mockResolvedValue({ status: 'complete', payment_status: 'unpaid' });
            if (state === 'unknown') stripe.checkout.sessions.retrieve.mockResolvedValue({ status: 'unknown' });
            if (state === 'missing-session') {
                const payment = candidate();
                (payment.job as any).marketplaceBooking = { jobId: payment.jobId };
                (payment as any).stripeCheckoutSessionId = null;
                prisma.servicePayment.findMany.mockResolvedValue([payment]);
            }
            expect(await lifecycle.expireUnpaidAcceptedJobs()).toBe(0);
            expect(prisma.$transaction).not.toHaveBeenCalled();
            expect(prisma.servicePayment.update).not.toHaveBeenCalled();
            expect(prisma.marketplaceBookingEvent.create).not.toHaveBeenCalled();
        });

        it('reconciles a validated paid checkout without releasing capacity', async () => {
            stripe.checkout.sessions.retrieve.mockResolvedValue({ id: 'cs_1', status: 'complete', payment_status: 'paid', payment_intent: 'pi_1' });
            expect(await lifecycle.expireUnpaidAcceptedJobs()).toBe(0);
            expect(payments.validateServiceCheckoutReceipt).toHaveBeenCalled();
            expect(services.markPaid).toHaveBeenCalledWith('job-1', 'payment-1', 'pi_1');
            expect(prisma.servicePayment.update).not.toHaveBeenCalled();
        });

        it.each(['paid-webhook', 'replaced-session', 'already-expired', 'deadline-changed'])('does not expire after concurrent %s', async (race) => {
            if (race === 'paid-webhook') prisma.servicePayment.findUnique.mockResolvedValue({ ...candidate(), status: 'PAID' });
            if (race === 'replaced-session') prisma.servicePayment.findUnique.mockResolvedValue({ ...candidate(), stripeCheckoutSessionId: 'cs_new' });
            if (race === 'already-expired') prisma.serviceJob.updateMany.mockResolvedValue({ count: 0 });
            if (race === 'deadline-changed') prisma.serviceJob.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
            expect(await lifecycle.expireUnpaidAcceptedJobs()).toBe(0);
            expect(prisma.servicePayment.update).not.toHaveBeenCalled();
            expect(prisma.marketplaceBookingEvent.create).not.toHaveBeenCalled();
            expect(notifications.create).not.toHaveBeenCalled();
        });
    });
});
