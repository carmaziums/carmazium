import { ServicesService } from './services.service';
import { MarketplaceBookingsService } from './marketplace-bookings.service';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';
describe('New provider fee policy checkout boundary', () => {
    afterEach(() => jest.restoreAllMocks());
    it.each([null, {}, { termsVersion: 'provider-fees-2026-12-05-v2' }])('blocks marked quote %p before recovery, payment writes or Stripe', async providerFeePolicy => {
        const db = { $transaction: jest.fn(), user: { findUnique: jest.fn() } };
        const payments = { isStripeInTestMode: () => true, getStripeClient: jest.fn(), refreshConnectAccountReadiness: jest.fn() };
        const services = { recoverDirectBookingCheckoutSession: jest.fn() };
        const config = { get: (key: string) => key === 'TRADEXCHANGE_PROVIDER_FEE_POLICY_SNAPSHOTS_ENABLED' ? 'false' : 'true' };
        const service = new MarketplaceBookingsService(db as any, config as any, {} as any, {} as any, payments as any, services as any);
        jest.spyOn(ServiceCustomerPermissionsService.prototype, 'job').mockResolvedValue({ customerId: 'customer' } as any);
        jest.spyOn(service as any, 'record').mockResolvedValue({
            job: { customerId: 'customer', status: 'ACCEPTED', acceptedAt: new Date(), payment: { status: 'PENDING', stripeCheckoutSessionId: null } },
            hold: { quotation: { details: { providerFeePolicy } } }, events: [{ action: 'CONFIRMED' }],
        });
        await expect(service.checkout('customer', 'job')).rejects.toThrow('awaiting verification');
        expect(services.recoverDirectBookingCheckoutSession).not.toHaveBeenCalled();
        expect(payments.getStripeClient).not.toHaveBeenCalled();
        expect(payments.refreshConnectAccountReadiness).not.toHaveBeenCalled();
        expect(db.user.findUnique).not.toHaveBeenCalled();
        expect(db.$transaction).not.toHaveBeenCalled();
    });
});

describe('New provider fee policy settlement boundary', () => {
    it.each(['RELEASE', 'REFUND', 'PARTIAL_REFUND'])('blocks administrator %s before any payment side effect', async outcome => {
        const job = { payment: { id: 'payment' }, marketplaceBooking: { hold: { quotation: { details: { providerFeePolicy: {} } } } } };
        const db = { serviceJob: { findUnique: jest.fn().mockResolvedValue(job) }, $transaction: jest.fn() };
        const payments = { getStripeClient: jest.fn() };
        const service = new ServicesService(db as any, {} as any, {} as any, payments as any, { get: () => 'false' } as any);
        await expect(service.adminResolveDispute('admin', 'job', { outcome, refundAmountPence: 5000 } as any)).rejects.toThrow('awaiting verification');
        expect(payments.getStripeClient).not.toHaveBeenCalled(); expect(db.$transaction).not.toHaveBeenCalled();
    });
    it('blocks customer, automatic and administrator release at the shared transfer boundary', async () => {
        const job = { payment: { id: 'payment' }, contractor: { user: {} }, marketplaceBooking: { hold: { quotation: { details: { providerFeePolicy: {} } } } } };
        const db = { serviceJob: { findUnique: jest.fn().mockResolvedValue(job) }, $transaction: jest.fn() };
        const payments = { getStripeClient: jest.fn() };
        const service = new ServicesService(db as any, {} as any, {} as any, payments as any, { get: () => 'false' } as any);
        for (const admin of [false, true])
            await expect((service as any).release('job', 'synthetic check', admin)).rejects.toThrow('awaiting verification');
        expect(payments.getStripeClient).not.toHaveBeenCalled(); expect(db.$transaction).not.toHaveBeenCalled();
    });
});
