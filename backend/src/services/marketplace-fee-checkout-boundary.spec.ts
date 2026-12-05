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
