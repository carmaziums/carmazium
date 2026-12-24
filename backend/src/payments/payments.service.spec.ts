// ─── Stripe mock (module-level, must be before all imports) ─────────────────
const mockPaymentIntentsCreate = jest.fn();
const mockPaymentIntentsRetrieve = jest.fn();
const mockCustomersCreate = jest.fn();
const mockEphemeralKeysCreate = jest.fn();
const mockConstructEvent = jest.fn();
const mockCheckoutSessionsCreate = jest.fn();
const mockCheckoutSessionsRetrieve = jest.fn();
const mockRefundsCreate = jest.fn();
const mockRefundsList = jest.fn();
const mockTransfersCreate = jest.fn();
const mockHpiCreatePendingReport = jest.fn();

jest.mock('stripe', () => {
    const MockStripe = jest.fn().mockImplementation(() => ({
        paymentIntents: { create: mockPaymentIntentsCreate, retrieve: mockPaymentIntentsRetrieve },
        customers: { create: mockCustomersCreate },
        ephemeralKeys: { create: mockEphemeralKeysCreate },
        webhooks: { constructEvent: mockConstructEvent },
        checkout: { sessions: { create: mockCheckoutSessionsCreate, retrieve: mockCheckoutSessionsRetrieve } },
        refunds: { create: mockRefundsCreate, list: mockRefundsList },
        transfers: { create: mockTransfersCreate },
    }));
    // `payments.service.ts` loads Stripe via a dynamic `await import('stripe')`
    // (unlike dealers.service.ts's static import) — __esModule: true is required
    // here so TS's dynamic-import interop unwraps `.default` to MockStripe itself
    // instead of double-wrapping it.
    return { __esModule: true, default: MockStripe };
});

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PaymentsService } from './payments.service';
import { SaleCancellationsService } from '../sale-cancellations/sale-cancellations.service';
import { PrismaService } from '../prisma/prisma.service';
import { HpiService } from '../hpi/hpi.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';
import { EmailService } from '../email/email.service';
import { FreeListingGrantsService } from '../free-listings/free-listing-grants.service';

function buildPrismaMock() {
    return {
        servicePayment: { findUnique: jest.fn() },
        listing: {
            findUnique: jest.fn(),
            update: jest.fn(),
        },
        user: {
            findUnique: jest.fn().mockResolvedValue({ id: 'user-1', email: 'buyer@example.com', stripeCustomerId: 'cus_existing' }),
            update: jest.fn(),
        },
        dealerProfile: {
            findUnique: jest.fn().mockResolvedValue(null),
        },
        dealerStaff: {
            findFirst: jest.fn().mockResolvedValue(null),
        },
        transaction: {
            create: jest.fn().mockResolvedValue({ id: 'txn-1' }),
            findUnique: jest.fn(),
            findFirst: jest.fn(),
            findMany: jest.fn().mockResolvedValue([]),
            update: jest.fn(),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        sale: {
            findFirst: jest.fn().mockResolvedValue(null),
            create: jest.fn(),
        },
        auction: {
            findUnique: jest.fn(),
            findFirst: jest.fn(),
            update: jest.fn(),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        $transaction: jest.fn((arg) => (Array.isArray(arg) ? Promise.all(arg) : arg(prismaTxProxy))),
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'auction-1' }]),
    };
}

// Used only by the $transaction((tx) => ...) callback form — mirror the same mock shape.
let prismaTxProxy: any;

function buildModule(prisma: any) {
    prismaTxProxy = prisma;
    // A fee-reservation recheck reads the currently configured winning auction
    // after taking the same row lock as a grant or expiry operation.
    prisma.auction.findUnique.mockImplementation(async () => {
        const auction = await prisma.auction.findFirst();
        return auction ? {
            listingId: 'listing-1', status: 'ENDED', deletedAt: null,
            wonAt: null, buyerFeeTransactionId: null, ...auction,
        } : null;
    });
    return Test.createTestingModule({
        providers: [
            PaymentsService,
            { provide: PrismaService, useValue: prisma },
            { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('sk_test_mock') } },
            { provide: HpiService, useValue: { createPendingReport: mockHpiCreatePendingReport } },
            { provide: NotificationsService, useValue: { create: jest.fn().mockResolvedValue(null) } },
            { provide: NotificationsGateway, useValue: { sendNotification: jest.fn() } },
            { provide: EmailService, useValue: {} },
            { provide: FreeListingGrantsService, useValue: {
                applyPurchaseGrantToAuctionIfEligible: jest.fn().mockResolvedValue(false),
            } },
        ],
    }).compile();
}

function readyRetailListing(overrides: Record<string, unknown> = {}) {
    return {
        id: 'listing-1',
        title: 'BMW M3 2020',
        price: 30000,
        sellerId: 'user-1',
        type: 'CLASSIFIED',
        badgeTier: 'BASIC',
        status: 'DRAFT',
        deletedAt: null,
        createdAt: new Date('2026-09-19T01:00:00.000Z'),
        images: Array.from({ length: 10 }, (_, i) => `image-${i}`),
        vrm: 'AB12CDE',
        make: 'BMW',
        model: 'M3',
        year: 2020,
        mileage: 25000,
        fuelType: 'PETROL',
        transmission: 'AUTOMATIC',
        bodyType: 'COUPE',
        location: 'Birmingham',
        owners: '1',
        doors: 5,
        seats: 5,
        numberOfKeys: 2,
        serviceHistory: 'Partial',
        mechanicalIssues: 'No known faults',
        electricalIssues: 'No known faults',
        description: 'Well presented vehicle with full details.',
        condition: 'GOOD',
        stolenRecovered: false,
        hasOutstandingFinance: false,
        isLegalRegisteredKeeper: true,
        isDepartedSale: false,
        hpiReport: { id: 'hpi-1' },
        ...overrides,
    };
}

describe('PaymentsService — createListingSession retail payment gate', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockCheckoutSessionsCreate.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);

        prisma.user.findUnique.mockResolvedValue({ id: 'user-1', role: 'USER' });
        mockCheckoutSessionsCreate.mockResolvedValue({ id: 'cs_mock', url: 'https://checkout.stripe.test/session' });
    });

    it('starts exactly £1 Basic checkout for a one-photo caravan without motor details or HPI', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({
            bodyType: 'CARAVAN', title: 'Synthetic caravan QA', price: 6900,
            images: ['synthetic-photo'], vrm: null, vin: null, year: null, mileage: null,
            make: null, model: null, fuelType: null, transmission: null, hpiReport: null,
            owners: null, numberOfKeys: null, serviceHistory: null, condition: null,
            mechanicalIssues: null, electricalIssues: null, description: null,
            partnerDistributionAcceptedAt: new Date(),
        }));
        await expect(service.createListingSession('BASIC', 'user-1', 'listing-1'))
            .resolves.toEqual({ url: 'https://checkout.stripe.test/session' });
        expect(prisma.transaction.create).toHaveBeenCalledWith({ data: expect.objectContaining({ amount: 1 }) });
        expect(mockCheckoutSessionsCreate).toHaveBeenCalledWith(expect.objectContaining({
            line_items: [expect.objectContaining({ price_data: expect.objectContaining({ unit_amount: 100 }) })],
        }));
        expect(mockHpiCreatePendingReport).not.toHaveBeenCalled();
    });

    it('charges the persisted BASIC tier even if the browser asks for PREMIUM', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing());

        await service.createListingSession('PREMIUM', 'user-1', 'listing-1');

        expect(prisma.transaction.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                listingId: 'listing-1',
                amount: 1,
                description: 'BASIC Listing Fee',
            }),
        });
        expect(mockCheckoutSessionsCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                metadata: expect.objectContaining({ badgeTier: 'BASIC' }),
                line_items: [
                    expect.objectContaining({
                        price_data: expect.objectContaining({ unit_amount: 100 }),
                    }),
                ],
            }),
        );
    });

    it('does not start Stripe checkout after an admin fee waiver', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing());
        prisma.transaction.findFirst.mockResolvedValue({ id: 'waived-fee', amount: 0 });
        await expect(service.createListingSession('BASIC', 'user-1', 'listing-1')).rejects.toThrow(/already been paid or waived/i);
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.create).not.toHaveBeenCalled();
    });

    it('rechecks draft status under the same row lock as admin publication', async () => {
        prisma.listing.findUnique.mockResolvedValueOnce(readyRetailListing()).mockResolvedValue(readyRetailListing({ status: 'ACTIVE' }));
        await expect(service.createListingSession('BASIC', 'user-1', 'listing-1')).rejects.toThrow(/only an unpaid retail draft/i);
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
    });

    it('heals a legacy FREE retail listing to BASIC before checkout', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({ badgeTier: 'FREE' }));

        await service.createListingSession('BASIC', 'user-1', 'listing-1');

        expect(prisma.listing.update).toHaveBeenCalledWith({
            where: { id: 'listing-1' },
            data: { badgeTier: 'BASIC' },
        });
        expect(prisma.transaction.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ amount: 1 }),
        });
    });

    it('rejects hosted checkout before charging when listing fields are incomplete', async () => {
        prisma.listing.findUnique.mockResolvedValue(
            readyRetailListing({ images: [] }),
        );

        await expect(
            service.createListingSession('BASIC', 'user-1', 'listing-1'),
        ).rejects.toThrow(/not ready for payment/i);

        expect(prisma.transaction.create).not.toHaveBeenCalled();
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
    });

    it.each(['doors', 'seats'])('rejects missing %s before hosted or native listing payment', async field => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({ [field]: null }));
        await expect(service.createListingSession('BASIC', 'user-1', 'listing-1'))
            .rejects.toThrow(new RegExp(`number of ${field}`));
        await expect(service.createPaymentSheet('listing-1', 'user-1', 1, 'LISTING_FEE', 'gbp', 'BASIC'))
            .rejects.toThrow(new RegExp(`number of ${field}`));
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
        expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.create).not.toHaveBeenCalled();
    });

    it('allows hosted checkout when HPI has not been requested', async () => {
        prisma.listing.findUnique.mockResolvedValue(
            readyRetailListing({ hpiReport: null }),
        );

        await expect(
            service.createListingSession('BASIC', 'user-1', 'listing-1'),
        ).resolves.toEqual({ url: 'https://checkout.stripe.test/session' });

        expect(prisma.transaction.create).toHaveBeenCalled();
        expect(mockCheckoutSessionsCreate).toHaveBeenCalled();
    });

    it('does not create retail checkout for an auction listing', async () => {
        prisma.listing.findUnique.mockResolvedValue({
            id: 'listing-1',
            sellerId: 'user-1',
            type: 'AUCTION',
            badgeTier: 'FREE',
            deletedAt: null,
        });

        await expect(
            service.createListingSession('BASIC', 'user-1', 'listing-1'),
        ).rejects.toThrow('Auction listings do not require a retail listing fee');

        expect(prisma.transaction.create).not.toHaveBeenCalled();
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
    });
});

describe('PaymentsService — createPaymentSheet (LISTING_FEE)', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockPaymentIntentsCreate.mockReset();
        mockCustomersCreate.mockReset();
        mockEphemeralKeysCreate.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);

        prisma.listing.findUnique.mockResolvedValue(readyRetailListing());
        mockEphemeralKeysCreate.mockResolvedValue({ secret: 'ek_mock' });
        mockPaymentIntentsCreate.mockResolvedValue({ id: 'pi_mock', client_secret: 'pi_mock_secret' });
    });

    it('does not create a mobile PaymentIntent after a completed fee waiver', async () => {
        prisma.transaction.findFirst.mockResolvedValue({ id: 'waived-fee', amount: 0 });
        await expect(service.createPaymentSheet('listing-1', 'user-1', 1, 'LISTING_FEE', 'gbp', 'BASIC')).rejects.toThrow(/already been paid or waived/i);
        expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.create).not.toHaveBeenCalled();
    });

    it('accepts type LISTING_FEE and includes the persisted badgeTier in PaymentIntent metadata', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({ badgeTier: 'PREMIUM' }));
        await service.createPaymentSheet('listing-1', 'user-1', 25, 'LISTING_FEE', 'gbp', 'PREMIUM');

        expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                amount: 2500,
                metadata: expect.objectContaining({
                    type: 'LISTING_FEE',
                    badgeTier: 'PREMIUM',
                }),
            }),
        );
    });

    it('rejects mobile listing-fee Payment Sheet before creating a PaymentIntent when incomplete', async () => {
        prisma.listing.findUnique.mockResolvedValue(
            readyRetailListing({ stolenRecovered: undefined }),
        );

        await expect(
            service.createPaymentSheet('listing-1', 'user-1', 1, 'LISTING_FEE', 'gbp', 'BASIC'),
        ).rejects.toThrow(/stolen\/recovered declaration/i);

        expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.create).not.toHaveBeenCalled();
    });

    it('omits badgeTier from metadata for non-listing-fee payment types', async () => {
        prisma.auction.findFirst.mockResolvedValue({
            id: 'auction-1',
            winnerId: 'user-1',
            buyerFeePaid: false,
        });
        await service.createPaymentSheet('listing-1', 'user-1', 125, 'COMMISSION', 'gbp');

        const callArg = mockPaymentIntentsCreate.mock.calls[0][0];
        expect(callArg.metadata.badgeTier).toBeUndefined();
    });

    it('uses the persisted retail tier when the mobile client omits badgeTier', async () => {
        await service.createPaymentSheet('listing-1', 'user-1', 25, 'LISTING_FEE', 'gbp', undefined);

        expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                amount: 100,
                metadata: expect.objectContaining({
                    type: 'LISTING_FEE',
                    badgeTier: 'BASIC',
                }),
            }),
        );
    });
});

describe('PaymentsService — reconcileAuctionFeeIntent', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockPaymentIntentsRetrieve.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    it('heals a delayed native auction-fee webhook and marks the ended auction paid', async () => {
        prisma.transaction.findUnique
            .mockResolvedValueOnce({
                id: 'txn-commission', userId: 'buyer-1', listingId: 'listing-auction',
                type: 'COMMISSION', status: 'PENDING', stripePaymentId: 'pi_commission',
            })
            .mockResolvedValueOnce({
                id: 'txn-commission', userId: 'buyer-1', listingId: 'listing-auction',
                type: 'COMMISSION', status: 'COMPLETED', amount: 125,
                stripePaymentId: 'pi_commission', deletedAt: null,
                createdAt: new Date('2026-10-01T11:00:00Z'),
            });
        mockPaymentIntentsRetrieve.mockResolvedValue({
            id: 'pi_commission',
            status: 'succeeded',
            metadata: {
                transactionId: 'txn-commission',
                userId: 'buyer-1',
                listingId: 'listing-auction',
                type: 'COMMISSION',
            },
        });
        prisma.auction.findFirst.mockResolvedValue({
            id: 'auction-1', status: 'ENDED', winnerId: 'buyer-1',
            wonAt: new Date('2026-10-01T10:00:00Z'),
            buyerFeePaid: false, buyerFeeTransactionId: null,
        });

        await expect(
            service.reconcileAuctionFeeIntent('txn-commission', 'buyer-1'),
        ).resolves.toEqual({ applied: true, status: 'succeeded' });

        expect(prisma.transaction.update).toHaveBeenCalledWith({
            where: { id: 'txn-commission' },
            data: {
                status: 'COMPLETED',
                stripePaymentId: 'pi_commission',
            },
        });
        expect(prisma.auction.updateMany).toHaveBeenCalledWith({
            where: {
                id: 'auction-1', listingId: 'listing-auction', deletedAt: null,
                status: 'ENDED', winnerId: 'buyer-1',
                wonAt: new Date('2026-10-01T10:00:00Z'),
                buyerFeePaid: false, buyerFeeTransactionId: null,
            },
            data: {
                buyerFeePaid: true,
                buyerFeeTransactionId: 'txn-commission',
            },
        });
    });

    it('never lets one buyer reconcile another buyers transaction', async () => {
        prisma.transaction.findUnique.mockResolvedValue({
            id: 'txn-commission',
            userId: 'buyer-2',
            listingId: 'listing-auction',
            type: 'COMMISSION',
            status: 'PENDING',
            stripePaymentId: 'pi_commission',
        });

        await expect(
            service.reconcileAuctionFeeIntent('txn-commission', 'buyer-1'),
        ).rejects.toThrow(/permission/i);

        expect(mockPaymentIntentsRetrieve).not.toHaveBeenCalled();
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('keeps an unconfirmed PaymentIntent pending and does not unlock the auction', async () => {
        prisma.transaction.findUnique.mockResolvedValue({
            id: 'txn-commission',
            userId: 'buyer-1',
            listingId: 'listing-auction',
            type: 'COMMISSION',
            status: 'PENDING',
            stripePaymentId: 'pi_commission',
        });
        mockPaymentIntentsRetrieve.mockResolvedValue({
            id: 'pi_commission',
            status: 'processing',
            metadata: {
                transactionId: 'txn-commission',
                userId: 'buyer-1',
                listingId: 'listing-auction',
                type: 'COMMISSION',
            },
        });

        await expect(
            service.reconcileAuctionFeeIntent('txn-commission', 'buyer-1'),
        ).resolves.toEqual({ applied: false, status: 'processing' });

        expect(prisma.transaction.update).not.toHaveBeenCalled();
        expect(prisma.auction.findFirst).not.toHaveBeenCalled();
        expect(prisma.auction.update).not.toHaveBeenCalled();
    });
});

describe('PaymentsService — hosted Checkout recovery ownership', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockCheckoutSessionsRetrieve.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    it('lets the session owner read their own Checkout status', async () => {
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_owner',
            status: 'complete',
            payment_status: 'paid',
            customer_details: { email: 'buyer@example.com' },
            metadata: {
                type: 'HPI_REPORT_EMAIL',
                userId: 'user-1',
                listingId: 'listing-1',
            },
            amount_total: 999,
            currency: 'gbp',
        });

        await expect(
            service.getSessionStatus('cs_owner', 'user-1'),
        ).resolves.toEqual({
            status: 'complete',
            paymentStatus: 'paid',
            customerEmail: 'buyer@example.com',
            metadata: {
                type: 'HPI_REPORT_EMAIL',
                userId: 'user-1',
                listingId: 'listing-1',
            },
            amountTotal: 999,
            currency: 'gbp',
        });
    });

    it('does not expose another users Checkout session by session id alone', async () => {
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_other',
            status: 'complete',
            payment_status: 'paid',
            metadata: {
                type: 'HPI_REPORT_EMAIL',
                userId: 'buyer-2',
                listingId: 'listing-1',
            },
        });

        await expect(
            service.getSessionStatus('cs_other', 'buyer-1'),
        ).rejects.toThrow(/permission/i);
    });

    it('allows verified FINANCE_MANAGER to inspect the dealerships auction-fee Checkout', async () => {
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_commission',
            status: 'complete',
            payment_status: 'paid',
            metadata: {
                type: 'COMMISSION',
                userId: 'owner-1',
                listingId: 'listing-auction',
            },
            amount_total: 12500,
            currency: 'gbp',
        });
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'FINANCE_MANAGER',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'owner-1',
                isVerified: true,
            },
        });

        await expect(
            service.getSessionStatus('cs_commission', 'finance-1'),
        ).resolves.toEqual(expect.objectContaining({
            status: 'complete',
            paymentStatus: 'paid',
            amountTotal: 12500,
        }));
    });

    it('blocks SALES_AGENT from auction-fee Checkout recovery', async () => {
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_commission',
            status: 'complete',
            payment_status: 'paid',
            metadata: {
                type: 'COMMISSION',
                userId: 'owner-1',
                listingId: 'listing-auction',
            },
        });
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'SALES_AGENT',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'owner-1',
                isVerified: true,
            },
        });

        await expect(
            service.getSessionStatus('cs_commission', 'sales-1'),
        ).rejects.toThrow(/does not allow this payment action/i);
    });

    it('keeps KYC Checkout recovery owner-only even for dealer ADMIN staff', async () => {
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_kyc',
            status: 'complete',
            payment_status: 'paid',
            metadata: {
                type: 'KYC_VERIFICATION',
                userId: 'owner-1',
                kycId: 'kyc-1',
            },
        });
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'ADMIN',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'owner-1',
                isVerified: true,
            },
        });

        await expect(
            service.getSessionStatus('cs_kyc', 'admin-staff-1'),
        ).rejects.toThrow(/does not allow this payment action/i);
    });

    it('blocks another user from applying an HPI email entitlement before any Stripe or HPI side effect', async () => {
        prisma.transaction.findFirst.mockResolvedValue({
            id: 'txn-hpi-email',
            userId: 'buyer-2',
            listingId: 'listing-1',
            type: 'HPI_REPORT_EMAIL',
            status: 'PENDING',
            stripePaymentId: 'cs_hpi_email',
        });

        await expect(
            service.applyHpiEmailFee('cs_hpi_email', 'buyer-1'),
        ).rejects.toThrow(/permission/i);

        expect(mockCheckoutSessionsRetrieve).not.toHaveBeenCalled();
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });
});

describe('PaymentsService — createPaymentSheet (F2: server-side amount, ignores client amount)', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockPaymentIntentsCreate.mockReset();
        mockCustomersCreate.mockReset();
        mockEphemeralKeysCreate.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);

        mockEphemeralKeysCreate.mockResolvedValue({ secret: 'ek_mock' });
        mockPaymentIntentsCreate.mockResolvedValue({ id: 'pi_mock', client_secret: 'pi_mock_secret' });
    });

    it.each(['FULL_PAYMENT', 'DEPOSIT'] as const)(
        'blocks retired %s vehicle-money Payment Sheet before creating Stripe or transaction state',
        async (type) => {
            await expect(
                service.createPaymentSheet('listing-1', 'user-1', 1, type, 'gbp'),
            ).rejects.toThrow(/does not collect vehicle purchase money/i);

            expect(prisma.listing.findUnique).not.toHaveBeenCalled();
            expect(prisma.transaction.create).not.toHaveBeenCalled();
            expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
        },
    );

    it('rejects a non-GBP auction fee before reserving or charging it', async () => {
        await expect(service.createCheckoutSession('listing-1', 'user-1', 125, 'COMMISSION', 'usd'))
            .rejects.toThrow('must be paid in GBP');
        expect(prisma.transaction.create).not.toHaveBeenCalled();
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
    });

    it('charges the fixed £125 auction buyer fee for COMMISSION regardless of client-supplied amount', async () => {
        prisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', title: 'BMW M3', price: 30000, deletedAt: null });
        prisma.auction.findFirst.mockResolvedValue({
            id: 'auction-1',
            winnerId: 'user-1',
            buyerFeePaid: false,
        });

        await service.createPaymentSheet('listing-1', 'user-1', 1, 'COMMISSION', 'gbp');

        expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(expect.objectContaining({ amount: 12500 }));
    });

    it('rejects an auction buyer-fee PaymentSheet when the caller is not the recorded winner', async () => {
        prisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', title: 'BMW M3', price: 30000, deletedAt: null });
        prisma.auction.findFirst.mockResolvedValue({
            id: 'auction-1',
            winnerId: 'different-user',
            buyerFeePaid: false,
        });

        await expect(
            service.createPaymentSheet('listing-1', 'user-1', 125, 'COMMISSION', 'gbp'),
        ).rejects.toThrow(/winning dealership/i);

        expect(prisma.transaction.create).not.toHaveBeenCalled();
        expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
    });

    it('rejects a second auction buyer-fee PaymentSheet after the auction is already paid', async () => {
        prisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', title: 'BMW M3', price: 30000, deletedAt: null });
        prisma.auction.findFirst.mockResolvedValue({
            id: 'auction-1',
            winnerId: 'user-1',
            buyerFeePaid: true,
        });

        await expect(
            service.createPaymentSheet('listing-1', 'user-1', 125, 'COMMISSION', 'gbp'),
        ).rejects.toThrow(/already been paid/i);

        expect(prisma.transaction.create).not.toHaveBeenCalled();
        expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
    });

    it('charges the real LISTING_FEES[badgeTier] amount regardless of a lower client-supplied amount', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({ badgeTier: 'PREMIUM' }));

        await service.createPaymentSheet('listing-1', 'user-1', 1, 'LISTING_FEE', 'gbp', 'PREMIUM');

        expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(expect.objectContaining({ amount: 2500 })); // £25 PREMIUM fee, not the client's £1
    });

    it('lets FINANCE_MANAGER pay a dealership auction fee while keeping the transaction on the owner', async () => {
        prisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', title: 'BMW M3', price: 30000, deletedAt: null });
        prisma.user.findUnique.mockResolvedValue({
            id: 'finance-1',
            email: 'finance@example.com',
            firstName: 'Fran',
            lastName: 'Finance',
            stripeCustomerId: 'cus_finance',
        });
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'FINANCE_MANAGER',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'owner-1',
                isVerified: true,
            },
        });
        prisma.auction.findFirst.mockResolvedValue({
            id: 'auction-1',
            winnerId: 'owner-1',
            buyerFeePaid: false,
        });

        await service.createPaymentSheet('listing-1', 'finance-1', 125, 'COMMISSION', 'gbp');

        expect(prisma.transaction.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                listingId: 'listing-1',
                userId: 'owner-1',
                amount: 125,
                type: 'COMMISSION',
            }),
        });
        expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                metadata: expect.objectContaining({
                    userId: 'owner-1',
                    actorUserId: 'finance-1',
                    type: 'COMMISSION',
                }),
            }),
        );
    });

    it('blocks SALES_AGENT from paying the dealership auction fee', async () => {
        prisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', title: 'BMW M3', price: 30000, deletedAt: null });
        prisma.user.findUnique.mockResolvedValue({
            id: 'sales-1',
            email: 'sales@example.com',
            stripeCustomerId: 'cus_sales',
        });
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'SALES_AGENT',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'owner-1',
                isVerified: true,
            },
        });

        await expect(
            service.createPaymentSheet('listing-1', 'sales-1', 125, 'COMMISSION', 'gbp'),
        ).rejects.toThrow(/does not allow auction fee payments/i);

        expect(prisma.transaction.create).not.toHaveBeenCalled();
    });

    it('lets FINANCE_MANAGER pay a dealership listing fee without moving listing ownership', async () => {
        prisma.listing.findUnique.mockResolvedValue(
            readyRetailListing({ sellerId: 'owner-1', badgeTier: 'BASIC' }),
        );
        prisma.user.findUnique.mockResolvedValue({
            id: 'finance-1',
            email: 'finance@example.com',
            stripeCustomerId: 'cus_finance',
        });
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'FINANCE_MANAGER',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'owner-1',
                isVerified: true,
            },
        });

        await service.createPaymentSheet('listing-1', 'finance-1', 1, 'LISTING_FEE', 'gbp', 'BASIC');

        expect(prisma.transaction.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                listingId: 'listing-1',
                userId: 'owner-1',
                amount: 1,
                type: 'LISTING_FEE',
            }),
        });
        expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                metadata: expect.objectContaining({
                    userId: 'owner-1',
                    actorUserId: 'finance-1',
                    type: 'LISTING_FEE',
                }),
            }),
        );
    });
});

describe('PaymentsService — handleWebhook checkout.session.completed (LISTING_FEE)', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockConstructEvent.mockReset();
        mockHpiCreatePendingReport.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    it('records hosted Checkout payment but does not submit an incomplete listing', async () => {
        prisma.listing.findUnique.mockResolvedValue(
            readyRetailListing({ description: '' }),
        );
        mockConstructEvent.mockReturnValue({
            type: 'checkout.session.completed',
            data: {
                object: {
                    id: 'cs_mock',
                    payment_status: 'paid',
                    payment_intent: 'pi_checkout',
                    metadata: {
                        transactionId: 'txn-1',
                        listingId: 'listing-1',
                        userId: 'user-1',
                        type: 'LISTING_FEE',
                        badgeTier: 'BASIC',
                    },
                },
            },
        });

        await service.handleWebhook(Buffer.from('{}'), 'sig');

        expect(prisma.transaction.update).toHaveBeenCalledWith({
            where: { id: 'txn-1' },
            data: {
                status: 'COMPLETED',
                stripePaymentId: 'pi_checkout',
            },
        });
        expect(prisma.listing.update).not.toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ status: 'PENDING_REVIEW' }),
            }),
        );
    });

    it('keeps a delayed unpaid retail Checkout pending until Stripe confirms payment', async () => {
        mockConstructEvent.mockReturnValue({
            type: 'checkout.session.completed',
            data: {
                object: {
                    id: 'cs_unpaid',
                    payment_status: 'unpaid',
                    metadata: {
                        transactionId: 'txn-1',
                        listingId: 'listing-1',
                        type: 'LISTING_FEE',
                        badgeTier: 'BASIC',
                    },
                },
            },
        });

        await service.handleWebhook(Buffer.from('{}'), 'sig');
        expect(prisma.transaction.update).not.toHaveBeenCalled();
        expect(prisma.listing.update).not.toHaveBeenCalled();
    });

    it('recognises a later async_payment_succeeded event for a paid Retail checkout', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing());
        mockConstructEvent.mockReturnValue({
            type: 'checkout.session.async_payment_succeeded',
            data: {
                object: {
                    id: 'cs_async_paid',
                    payment_intent: 'pi_async_paid',
                    payment_status: 'paid',
                    metadata: {
                        transactionId: 'txn-1',
                        listingId: 'listing-1',
                        userId: 'user-1',
                        type: 'LISTING_FEE',
                        badgeTier: 'BASIC',
                    },
                },
            },
        });

        await service.handleWebhook(Buffer.from('{}'), 'sig');
        expect(prisma.transaction.update).toHaveBeenCalledWith({
            where: { id: 'txn-1' },
            data: { status: 'COMPLETED', stripePaymentId: 'pi_async_paid' },
        });
        expect(prisma.listing.update).toHaveBeenCalledWith({
            where: { id: 'listing-1' },
            data: { status: 'PENDING_REVIEW', rejectionReason: null, badgeTier: 'BASIC' },
        });
    });
});

describe('PaymentsService — handleWebhook payment_intent.succeeded (LISTING_FEE)', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockConstructEvent.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing());
    });

    it('moves the listing to PENDING_REVIEW (not ACTIVE) when a PREMIUM LISTING_FEE PaymentIntent succeeds — featuring is deferred to admin approval', async () => {
        mockConstructEvent.mockReturnValue({
            type: 'payment_intent.succeeded',
            data: {
                object: {
                    id: 'pi_mock',
                    metadata: { transactionId: 'txn-1', listingId: 'listing-1', type: 'LISTING_FEE', badgeTier: 'PREMIUM' },
                },
            },
        });

        await service.handleWebhook(Buffer.from('{}'), 'sig');

        expect(prisma.transaction.update).toHaveBeenCalledWith({
            where: { id: 'txn-1' },
            data: { status: 'COMPLETED', stripePaymentId: 'pi_mock' },
        });
        expect(prisma.listing.update).toHaveBeenCalledWith({
            where: { id: 'listing-1' },
            data: expect.objectContaining({
                status: 'PENDING_REVIEW',
                badgeTier: 'PREMIUM',
            }),
        });
    });

    it('creates the included HPI request when a STANDARD listing fee succeeds', async () => {
        prisma.listing.findUnique.mockResolvedValue(
            readyRetailListing({ badgeTier: 'STANDARD' }),
        );
        mockConstructEvent.mockReturnValue({
            type: 'payment_intent.succeeded',
            data: {
                object: {
                    id: 'pi_standard',
                    metadata: { transactionId: 'txn-standard', listingId: 'listing-1', type: 'LISTING_FEE', badgeTier: 'STANDARD' },
                },
            },
        });

        await service.handleWebhook(Buffer.from('{}'), 'sig');

        expect(mockHpiCreatePendingReport).toHaveBeenCalledWith(
            'listing-1',
            'AB12CDE',
            'txn-standard',
        );
    });

    it('records genuine payment but leaves an incomplete listing out of review', async () => {
        prisma.listing.findUnique.mockResolvedValue(
            readyRetailListing({ images: [] }),
        );
        mockConstructEvent.mockReturnValue({
            type: 'payment_intent.succeeded',
            data: {
                object: {
                    id: 'pi_mock',
                    metadata: {
                        transactionId: 'txn-1',
                        listingId: 'listing-1',
                        type: 'LISTING_FEE',
                        badgeTier: 'BASIC',
                    },
                },
            },
        });

        await service.handleWebhook(Buffer.from('{}'), 'sig');

        expect(prisma.transaction.update).toHaveBeenCalledWith({
            where: { id: 'txn-1' },
            data: { status: 'COMPLETED', stripePaymentId: 'pi_mock' },
        });
        expect(prisma.listing.update).not.toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ status: 'PENDING_REVIEW' }),
            }),
        );
    });

    it('moves a BASIC tier LISTING_FEE payment to PENDING_REVIEW the same way', async () => {
        mockConstructEvent.mockReturnValue({
            type: 'payment_intent.succeeded',
            data: {
                object: {
                    id: 'pi_mock',
                    metadata: { transactionId: 'txn-1', listingId: 'listing-1', type: 'LISTING_FEE', badgeTier: 'BASIC' },
                },
            },
        });

        await service.handleWebhook(Buffer.from('{}'), 'sig');

        expect(prisma.listing.update).toHaveBeenCalledWith({
            where: { id: 'listing-1' },
            data: expect.objectContaining({
                status: 'PENDING_REVIEW',
                badgeTier: 'BASIC',
            }),
        });
    });
});

describe('PaymentsService — auction buyer-fee refunds', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockCheckoutSessionsRetrieve.mockReset();
        mockRefundsCreate.mockReset();
        mockRefundsCreate.mockImplementation(async ({ amount }) => ({ id: 're_synthetic', amount, status: 'succeeded' }));
        mockRefundsList.mockReset();
        mockRefundsList.mockResolvedValue({ data: [] });
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);

        prisma.auction.findUnique.mockResolvedValue({
            id: 'auction-1',
            buyerFeeTransactionId: 'txn-commission',
        });
    });

    it('refunds a native PaymentSheet commission directly from its PaymentIntent id', async () => {
        prisma.transaction.findUnique.mockResolvedValue({
            id: 'txn-commission',
            stripePaymentId: 'pi_native_commission',
        });

        await service.issueRefundForAuction('auction-1');

        expect(mockCheckoutSessionsRetrieve).not.toHaveBeenCalled();
        expect(mockRefundsCreate).toHaveBeenCalledWith({
            payment_intent: 'pi_native_commission',
            amount: 10000,
        }, { idempotencyKey: 'auction-buyer-fee-refund-txn-commission-10000-10000' });
        expect(prisma.transaction.update).toHaveBeenCalledWith({
            where: { id: 'txn-commission' },
            data: { status: 'REFUNDED' },
        });
    });

    it('keeps hosted web Checkout refunds working through the session PaymentIntent', async () => {
        prisma.transaction.findUnique.mockResolvedValue({
            id: 'txn-commission',
            stripePaymentId: 'cs_web_commission',
        });
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            payment_intent: 'pi_from_checkout',
        });

        await service.issueRefundForAuction('auction-1');

        expect(mockCheckoutSessionsRetrieve).toHaveBeenCalledWith('cs_web_commission');
        expect(mockRefundsCreate).toHaveBeenCalledWith({
            payment_intent: 'pi_from_checkout',
            amount: 10000,
        }, { idempotencyKey: 'auction-buyer-fee-refund-txn-commission-10000-10000' });
    });

    it('refunds the full £125 after a faulted purchase-linked inspection', async () => {
        prisma.transaction.findUnique.mockResolvedValue({
            id: 'txn-commission',
            status: 'COMPLETED',
            stripePaymentId: 'pi_native_commission',
        });

        await service.issueFullRefundForAuctionInspection('auction-1');

        expect(mockRefundsCreate).toHaveBeenCalledWith(
            {
                payment_intent: 'pi_native_commission',
                amount: 12500,
            },
            {
                idempotencyKey: 'auction-buyer-fee-refund-txn-commission-12500-12500',
            },
        );
        expect(prisma.transaction.update).toHaveBeenCalledWith({
            where: { id: 'txn-commission' },
            data: { status: 'REFUNDED' },
        });
    });

    it('tops up an earlier £100 handover refund with only the remaining £25', async () => {
        prisma.transaction.findUnique.mockResolvedValue({
            id: 'txn-commission',
            status: 'REFUNDED',
            stripePaymentId: 'pi_native_commission',
        });
        mockRefundsList.mockResolvedValue({
            data: [{ id: 're_partial', amount: 10000, status: 'succeeded' }],
        });

        await service.issueFullRefundForAuctionInspection('auction-1');

        expect(mockRefundsCreate).toHaveBeenCalledWith(
            {
                payment_intent: 'pi_native_commission',
                amount: 2500,
            },
            {
                idempotencyKey: 'auction-buyer-fee-refund-txn-commission-12500-2500',
            },
        );
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('does not create another refund when Stripe already shows the full £125 refunded', async () => {
        prisma.transaction.findUnique.mockResolvedValue({
            id: 'txn-commission',
            status: 'REFUNDED',
            stripePaymentId: 'pi_native_commission',
        });
        mockRefundsList.mockResolvedValue({
            data: [{ id: 're_full', amount: 12500, status: 'succeeded' }],
        });

        await service.issueFullRefundForAuctionInspection('auction-1');

        expect(mockRefundsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it.each(['pending', 'requires_action'])('does not declare a %s existing full refund complete', async status => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsList.mockResolvedValue({ data: [{ id: 're_waiting', amount: 12500, status }] });
        await expect(service.issueFullRefundForAuctionCancellation('auction-1')).rejects.toThrow(/refund.*pending|refund.*processing/i);
        expect(mockRefundsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it.each(['pending', 'requires_action', 'failed', 'canceled', null])('does not finalize a newly created refund with status %s', async status => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsCreate.mockResolvedValue({ id: 're_new', amount: 12500, status });
        await expect(service.issueFullRefundForAuctionInspection('auction-1')).rejects.toThrow(/refund/i);
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('holds the remaining amount while an earlier partial refund is pending', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsList.mockResolvedValue({ data: [{ id: 're_partial', amount: 10000, status: 'pending' }] });
        await expect(service.issueFullRefundForAuctionCancellation('auction-1')).rejects.toThrow(/refund/i);
        expect(mockRefundsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('finishes a retry after Stripe confirms the existing refund succeeded without sending money again', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsList.mockResolvedValueOnce({ data: [{ id: 're_waiting', amount: 12500, status: 'pending' }] })
            .mockResolvedValueOnce({ data: [{ id: 're_waiting', amount: 12500, status: 'succeeded' }] });
        await expect(service.issueFullRefundForAuctionCancellation('auction-1')).rejects.toThrow();
        await expect(service.issueFullRefundForAuctionCancellation('auction-1')).resolves.toBe(125);
        expect(mockRefundsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.update).toHaveBeenCalledTimes(1);
    });

    it('fails closed when the refund list is incomplete', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsList.mockResolvedValue({ data: [], has_more: true });
        await expect(service.issueFullRefundForAuctionCancellation('auction-1')).rejects.toThrow(/review|history/i);
        expect(mockRefundsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('uses the same retry key across cancellation and inspection of the same fee', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsCreate.mockRejectedValue(new Error('Synthetic network timeout'));
        await expect(service.issueFullRefundForAuctionCancellation('auction-1')).rejects.toThrow('timeout');
        await expect(service.issueFullRefundForAuctionInspection('auction-1')).rejects.toThrow('timeout');
        expect(mockRefundsCreate.mock.calls[0][1].idempotencyKey).toBe(mockRefundsCreate.mock.calls[1][1].idempotencyKey);
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('does not reverse a sale or notify customers of completion while its refund is pending', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsCreate.mockResolvedValue({ id: 're_pending', amount: 12500, status: 'pending' });
        prisma.saleCancellationRequest = { findUnique: jest.fn().mockResolvedValue({ id: 'request', listingId: 'listing', sellerId: 'seller', buyerId: 'buyer', auctionId: 'auction-1', status: 'PENDING_ADMIN' }), update: jest.fn() };
        const notifications: any = { create: jest.fn() };
        const cancellations = new SaleCancellationsService(prisma, notifications, service, {} as any, {} as any);
        jest.spyOn(cancellations as any, 'context').mockResolvedValue({ sellerId: 'seller', buyerId: 'buyer', listing: { id: 'listing', title: 'Synthetic QA vehicle' }, auction: { id: 'auction-1', buyerFeePaid: true, buyerFeeTransactionId: 'txn-commission' } });
        await expect(cancellations.adminReview('request', 'admin', 'APPROVE', 'Reviewed', true)).rejects.toThrow(/processing/i);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.listing.update).not.toHaveBeenCalled();
        expect(prisma.saleCancellationRequest.update).not.toHaveBeenCalled();
        expect(notifications.create).not.toHaveBeenCalled();
    });

    it('does not issue a second legacy £100 refund when that amount already succeeded', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'REFUNDED', stripePaymentId: 'pi_native_commission' });
        mockRefundsList.mockResolvedValue({ data: [{ id: 're_existing', amount: 10000, status: 'succeeded' }] });
        await expect(service.issueRefundForAuction('auction-1')).resolves.toBe(100);
        expect(mockRefundsCreate).not.toHaveBeenCalled();
    });

    it('does not mark a legacy £100 refund completed while it is pending', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsCreate.mockResolvedValue({ id: 're_pending', amount: 10000, status: 'pending' });
        await expect(service.issueRefundForAuction('auction-1')).rejects.toThrow(/processing/i);
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('does not count a failed earlier refund toward the amount owed', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsList.mockResolvedValue({ data: [{ id: 're_failed', amount: 10000, status: 'failed' }] });
        await expect(service.issueFullRefundForAuctionCancellation('auction-1')).resolves.toBe(125);
        expect(mockRefundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_native_commission', amount: 12500 }, expect.anything());
    });

    it('rejects a succeeded response for the wrong amount', async () => {
        prisma.transaction.findUnique.mockResolvedValue({ id: 'txn-commission', status: 'COMPLETED', stripePaymentId: 'pi_native_commission' });
        mockRefundsCreate.mockResolvedValue({ id: 're_wrong', amount: 100, status: 'succeeded' });
        await expect(service.issueFullRefundForAuctionCancellation('auction-1')).rejects.toThrow(/not been confirmed/i);
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

});

describe('Auction buyer fee webhook settlement validation', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockConstructEvent.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    it('does not mark a checkout fee paid when Checkout has completed but funds are still unpaid', async () => {
        mockConstructEvent.mockReturnValue({
            type: 'checkout.session.completed',
            data: { object: {
                id: 'cs_unsettled_fee', payment_status: 'unpaid',
                metadata: {
                    transactionId: 'fee-1', listingId: 'listing-1',
                    userId: 'buyer-1', type: 'COMMISSION',
                },
            }},
        });
        await service.handleWebhook(Buffer.from('{}'), 'signature');
        expect(prisma.transaction.update).not.toHaveBeenCalled();
        expect(prisma.auction.updateMany).not.toHaveBeenCalled();
    });
});

describe('PaymentsService — seller bonus Stripe idempotency', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockTransfersCreate.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    it('uses the supplied idempotency key for the £100 Connect transfer', async () => {
        mockTransfersCreate.mockResolvedValue({ id: 'tr_seller_bonus' });

        await expect(
            service.issueSellerPayout(
                'acct_seller',
                10000,
                'auction-seller-bonus-auction-1',
            ),
        ).resolves.toBe('tr_seller_bonus');

        expect(mockTransfersCreate).toHaveBeenCalledWith(
            {
                amount: 10000,
                currency: 'gbp',
                destination: 'acct_seller',
            },
            { idempotencyKey: 'auction-seller-bonus-auction-1' },
        );
    });
});

describe('PaymentsService — createCheckoutSession (F6: server-side amount, same fix as F2)', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockCheckoutSessionsCreate.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);

        mockCheckoutSessionsCreate.mockResolvedValue({ id: 'cs_mock', url: 'https://checkout.stripe.com/cs_mock' });
    });

    it.each(['FULL_PAYMENT', 'DEPOSIT'] as const)(
        'blocks retired %s hosted vehicle-money checkout before creating Stripe or transaction state',
        async (type) => {
            await expect(
                service.createCheckoutSession('listing-1', 'user-1', 1, type, 'gbp'),
            ).rejects.toThrow(/does not collect vehicle purchase money/i);

            expect(prisma.listing.findUnique).not.toHaveBeenCalled();
            expect(prisma.transaction.create).not.toHaveBeenCalled();
            expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
        },
    );

    it('refuses a new hosted checkout after the authoritative 72-hour win deadline', async () => {
        prisma.listing.findUnique.mockResolvedValue({
            id: 'listing-1', title: 'BMW M3', price: 30000, deletedAt: null,
        });
        prisma.auction.findFirst.mockResolvedValue({
            id: 'auction-1', status: 'ENDED', winnerId: 'user-1',
            buyerFeePaid: false,
            wonAt: new Date(Date.now() - 73 * 60 * 60 * 1000),
        });
        await expect(
            service.createCheckoutSession('listing-1', 'user-1', 125, 'COMMISSION'),
        ).rejects.toThrow(/72-hour buyer fee deadline/i);
        expect(prisma.transaction.create).not.toHaveBeenCalled();
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
    });

    it('charges the fixed £125 auction buyer fee for COMMISSION regardless of client-supplied amount', async () => {
        prisma.listing.findUnique.mockResolvedValue({ id: 'listing-1', title: 'BMW M3', price: 30000, make: 'BMW', model: 'M3', year: 2022, images: [], deletedAt: null });
        prisma.auction.findFirst.mockResolvedValue({
            id: 'auction-1',
            winnerId: 'user-1',
            buyerFeePaid: false,
        });

        await service.createCheckoutSession('listing-1', 'user-1', 1, 'COMMISSION', 'gbp');
        const checkout = mockCheckoutSessionsCreate.mock.calls[0][0];
        expect(checkout).not.toHaveProperty('payment_method_types');
        expect(checkout).not.toHaveProperty('payment_intent_data.transfer_data');
        expect(checkout.line_items[0].price_data.currency).toBe('gbp');


        expect(mockCheckoutSessionsCreate).toHaveBeenCalledWith(
            expect.objectContaining({
                line_items: [expect.objectContaining({ price_data: expect.objectContaining({ unit_amount: 12500 }) })],
            }),
        );
    });
});


describe('PaymentsService — TradeXchange SERVICE_JOB webhook', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockConstructEvent.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    it('hands a completed service checkout to ServicesService with the exact job, payment and PaymentIntent ids', async () => {
        const markServiceJobPaid = jest
            .spyOn(service as any, 'markServiceJobPaid')
            .mockResolvedValue(undefined);

        mockConstructEvent.mockReturnValue({
            type: 'checkout.session.completed',
            data: {
                object: {
                    id: 'cs_service_1', payment_status: 'paid', mode: 'payment', status: 'complete', amount_total: 20000, currency: 'gbp', livemode: false,
                    payment_intent: 'pi_service_1',
                    metadata: {
                        type: 'SERVICE_JOB',
                        jobId: 'job-1',
                        paymentId: 'payment-1',
                        userId: 'customer-1',
                    },
                },
            },
        });

        prisma.servicePayment.findUnique.mockResolvedValue({ id: 'payment-1', jobId: 'job-1', grossPence: 20000, stripeCheckoutSessionId: 'cs_service_1', job: { customerId: 'customer-1' } });
        await service.handleWebhook(Buffer.from('{}'), 'sig');

        expect(markServiceJobPaid).toHaveBeenCalledTimes(1);
        expect(markServiceJobPaid).toHaveBeenCalledWith(
            'job-1',
            'payment-1',
            'pi_service_1',
        );
    });

    it.each([{ amount_total: 100 }, { currency: 'usd' }, { id: 'cs_other' }, { livemode: true }])('does not settle a mismatched signed service receipt: %j', async (patch) => {
        const settle = jest.spyOn(service as any, 'markServiceJobPaid').mockResolvedValue(undefined);
        prisma.servicePayment.findUnique.mockResolvedValue({ id: 'payment-1', jobId: 'job-1', grossPence: 20000, stripeCheckoutSessionId: 'cs_service_1', job: { customerId: 'customer-1' } });
        mockConstructEvent.mockReturnValue({ type: 'checkout.session.completed', data: { object: {
            id: 'cs_service_1', payment_status: 'paid', mode: 'payment', status: 'complete', amount_total: 20000, currency: 'gbp', livemode: false,
            payment_intent: 'pi_service_1', metadata: { type: 'SERVICE_JOB', jobId: 'job-1', paymentId: 'payment-1', userId: 'customer-1' }, ...patch,
        } } });
        await expect(service.handleWebhook(Buffer.from('{}'), 'sig')).rejects.toThrow('reconciliation');
        expect(settle).not.toHaveBeenCalled();
    });

    it('propagates a service payment transition failure so Stripe can retry the webhook', async () => {
        jest
            .spyOn(service as any, 'markServiceJobPaid')
            .mockRejectedValue(new Error('temporary database failure'));

        mockConstructEvent.mockReturnValue({
            type: 'checkout.session.completed',
            data: {
                object: {
                    id: 'cs_service_retry', payment_status: 'paid', mode: 'payment', status: 'complete', amount_total: 20000, currency: 'gbp', livemode: false,
                    payment_intent: 'pi_service_retry',
                    metadata: {
                        type: 'SERVICE_JOB',
                        jobId: 'job-retry',
                        paymentId: 'payment-retry', userId: 'customer-1',
                    },
                },
            },
        });

        prisma.servicePayment.findUnique.mockResolvedValue({ id: 'payment-retry', jobId: 'job-retry', grossPence: 20000, stripeCheckoutSessionId: 'cs_service_retry', job: { customerId: 'customer-1' } });
        await expect(
            service.handleWebhook(Buffer.from('{}'), 'sig'),
        ).rejects.toThrow('temporary database failure');
    });
});


describe('PaymentsService — seller HPI checkout and Payment Sheet ownership', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockCheckoutSessionsCreate.mockReset();
        mockPaymentIntentsCreate.mockReset();
        mockEphemeralKeysCreate.mockReset();
        mockCheckoutSessionsCreate.mockResolvedValue({ id: 'cs_hpi_test', url: 'https://checkout.stripe.test/hpi' });
        mockPaymentIntentsCreate.mockResolvedValue({ id: 'pi_hpi_test', client_secret: 'pi_hpi_test_secret' });
        mockEphemeralKeysCreate.mockResolvedValue({ secret: 'ek_hpi_test' });
        prisma = buildPrismaMock();
        const module = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    it('prevents another account purchasing HPI against somebody else\'s vehicle in either channel', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({ sellerId: 'different-owner' }));
        await expect(service.createHpiSession('AB12CDE', 'user-1', 'listing-1')).rejects.toThrow(/permission/i);
        await expect(
            service.createPaymentSheet('listing-1', 'user-1', 9.99, 'HPI_REPORT', 'gbp', undefined, 'AB12CDE'),
        ).rejects.toThrow(/permission/i);
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
        expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.create).not.toHaveBeenCalled();
    });

    it('rejects a spoofed/mismatched vehicle registration before creating either payment', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({ sellerId: 'user-1' }));
        await expect(service.createHpiSession('CD34 EFG', 'user-1', 'listing-1')).rejects.toThrow(/registration/i);
        await expect(
            service.createPaymentSheet('listing-1', 'user-1', 9.99, 'HPI_REPORT', 'gbp', undefined, 'CD34EFG'),
        ).rejects.toThrow(/registration/i);
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
        expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
        expect(prisma.transaction.create).not.toHaveBeenCalled();
    });

    it('rejects deleted or missing listings before creating HPI payments', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({ deletedAt: new Date() }));
        await expect(service.createHpiSession('AB12CDE', 'user-1', 'listing-1')).rejects.toThrow(/not found/i);
        await expect(
            service.createPaymentSheet('listing-1', 'user-1', 9.99, 'HPI_REPORT', 'gbp', undefined, 'AB12CDE'),
        ).rejects.toThrow(/not found/i);
        expect(mockCheckoutSessionsCreate).not.toHaveBeenCalled();
        expect(mockPaymentIntentsCreate).not.toHaveBeenCalled();
    });

    it('uses the persisted canonical vehicle registration for the real seller in web and native sessions', async () => {
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing({ sellerId: 'user-1', vrm: 'AB12 CDE' }));
        await service.createHpiSession('ab12cde', 'user-1', 'listing-1');
        expect(mockCheckoutSessionsCreate).toHaveBeenCalledWith(expect.objectContaining({
            metadata: expect.objectContaining({ vrm: 'AB12CDE', listingId: 'listing-1' }),
        }));
        await service.createPaymentSheet('listing-1', 'user-1', 9.99, 'HPI_REPORT', 'gbp', undefined, 'ab12cde');
        expect(mockPaymentIntentsCreate).toHaveBeenCalledWith(expect.objectContaining({
            amount: 999, metadata: expect.objectContaining({ vrm: 'AB12CDE', type: 'HPI_REPORT' }),
        }));
    });
});

describe('PaymentsService — confirmed status-only listing fee reconciliation', () => {
    let service: PaymentsService;
    let prisma: any;

    beforeEach(async () => {
        mockConstructEvent.mockReset();
        mockCheckoutSessionsRetrieve.mockReset();
        mockPaymentIntentsRetrieve.mockReset();
        mockHpiCreatePendingReport.mockReset();
        prisma = buildPrismaMock();
        const module: TestingModule = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    const pending = (reference: string, amount = 1) => ({
        id: 'txn-1', listingId: 'listing-1', amount, stripePaymentId: reference,
    });

    it('marks a Stripe-confirmed expired Checkout FAILED without changing listing or touching other payments', async () => {
        prisma.transaction.findMany.mockResolvedValue([pending('cs_expired')]);
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_expired', status: 'expired', payment_status: 'unpaid', amount_total: 100,
            metadata: { transactionId: 'txn-1', listingId: 'listing-1', type: 'LISTING_FEE' },
        });
        const report = await service.reconcilePendingListingFees();
        expect(report).toEqual({ examined: 1, completed: 0, failed: 1, unresolved: 0 });
        expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
            where: { id: 'txn-1', status: 'PENDING', type: 'LISTING_FEE' },
            data: { status: 'FAILED' },
        });
        expect(prisma.listing.update).not.toHaveBeenCalled();
    });

    it('heals a genuinely paid older Checkout and submits only a complete listing', async () => {
        prisma.transaction.findMany.mockResolvedValue([pending('cs_paid')]);
        prisma.listing.findUnique.mockResolvedValue(readyRetailListing());
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_paid', status: 'complete', payment_status: 'paid', amount_total: 100,
            payment_intent: 'pi_paid', metadata: {
                transactionId: 'txn-1', listingId: 'listing-1', type: 'LISTING_FEE', badgeTier: 'BASIC',
            },
        });
        const report = await service.reconcilePendingListingFees();
        expect(report).toEqual({ examined: 1, completed: 1, failed: 0, unresolved: 0 });
        expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
            where: { id: 'txn-1', status: 'PENDING', type: 'LISTING_FEE' },
            data: { status: 'COMPLETED', stripePaymentId: 'pi_paid' },
        });
        expect(prisma.listing.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ status: 'PENDING_REVIEW' }),
        }));
    });

    it('does not mark an unsettled async Checkout as FAILED', async () => {
        prisma.transaction.findMany.mockResolvedValue([pending('cs_processing')]);
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_processing', status: 'complete', payment_status: 'unpaid', amount_total: 100,
            metadata: { transactionId: 'txn-1', listingId: 'listing-1', type: 'LISTING_FEE' },
        });
        const report = await service.reconcilePendingListingFees();
        expect(report.unresolved).toBe(1);
        expect(prisma.transaction.updateMany).not.toHaveBeenCalled();
    });

    it('never guesses a failure if a session belongs to another Stripe account or is missing', async () => {
        prisma.transaction.findMany.mockResolvedValue([pending('cs_missing')]);
        mockCheckoutSessionsRetrieve.mockRejectedValue(new Error('No such checkout.session'));
        const report = await service.reconcilePendingListingFees();
        expect(report.unresolved).toBe(1);
        expect(prisma.transaction.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a Stripe session associated with the wrong transaction or amount', async () => {
        prisma.transaction.findMany.mockResolvedValue([pending('cs_wrong')]);
        mockCheckoutSessionsRetrieve.mockResolvedValue({
            id: 'cs_wrong', status: 'complete', payment_status: 'paid', amount_total: 2500,
            metadata: { transactionId: 'txn-other', listingId: 'listing-1', type: 'LISTING_FEE' },
        });
        const report = await service.reconcilePendingListingFees();
        expect(report.unresolved).toBe(1);
        expect(prisma.transaction.updateMany).not.toHaveBeenCalled();
    });

    it('uses terminal canceled PaymentIntent but not retryable requires_payment_method as failure', async () => {
        prisma.transaction.findMany.mockResolvedValue([pending('pi_cancel'), pending('pi_retry')]);
        mockPaymentIntentsRetrieve.mockImplementation(async (id) => ({
            id, status: id === 'pi_cancel' ? 'canceled' : 'requires_payment_method',
            amount: 100, metadata: { transactionId: 'txn-1', type: 'LISTING_FEE' },
        }));
        const report = await service.reconcilePendingListingFees();
        expect(report.failed).toBe(1);
        expect(report.unresolved).toBe(1);
        expect(prisma.transaction.updateMany).toHaveBeenCalledTimes(1);
    });

    it('ignores a late checkout expiration after the fee was completed', async () => {
        mockConstructEvent.mockReturnValue({
            type: 'checkout.session.expired', data: { object: {
                id: 'cs_late', metadata: { transactionId: 'txn-1', type: 'LISTING_FEE' },
            } },
        });
        await service.handleWebhook(Buffer.from('{}'), 'sig');
        expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
            where: { id: 'txn-1', status: 'PENDING', type: 'LISTING_FEE' },
            data: { status: 'FAILED' },
        });
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('handles delayed Checkout failure and terminal canceled native PaymentIntent', async () => {
        mockConstructEvent.mockReturnValue({
            type: 'checkout.session.async_payment_failed', data: { object: {
                metadata: { transactionId: 'txn-1', type: 'LISTING_FEE' },
            } },
        });
        await service.handleWebhook(Buffer.from('{}'), 'sig');
        mockConstructEvent.mockReturnValue({
            type: 'payment_intent.canceled', data: { object: {
                metadata: { transactionId: 'txn-1', type: 'LISTING_FEE' },
            } },
        });
        await service.handleWebhook(Buffer.from('{}'), 'sig');
        expect(prisma.transaction.updateMany).toHaveBeenCalledTimes(2);
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });
});



describe('PaymentsService — Pay by Bank settlement gate for every hosted product', () => {
    let service: PaymentsService;
    let prisma: any;
    beforeEach(async () => {
        mockConstructEvent.mockReset();
        mockHpiCreatePendingReport.mockReset();
        prisma = buildPrismaMock();
        const module = await buildModule(prisma);
        service = module.get<PaymentsService>(PaymentsService);
    });

    it.each(['COMMISSION', 'LISTING_FEE', 'SERVICE_JOB', 'HPI_REPORT', 'HPI_REPORT_EMAIL', 'KYC_VERIFICATION', 'FEATURED_BOOST'])(
        'does not fulfill %s when bank authorization completes without confirmed funds', async type => {
            const kyc = jest.spyOn(service as any, 'markKycFeePaid').mockResolvedValue(undefined);
            const serviceJob = jest.spyOn(service as any, 'markServiceJobPaid').mockResolvedValue(undefined);
            mockConstructEvent.mockReturnValue({
                type: 'checkout.session.completed',
                data: { object: { id: 'cs_bank_pending', payment_status: 'unpaid',
                    metadata: { type, transactionId: 'txn-1', listingId: 'listing-1',
                        boostId: 'boost-1', kycId: 'kyc-1', jobId: 'job-1', paymentId: 'payment-1' } } },
            });
            await service.handleWebhook(Buffer.from('{}'), 'sig');
            expect(prisma.transaction.update).not.toHaveBeenCalled();
            expect(prisma.listing.update).not.toHaveBeenCalled();
            expect(kyc).not.toHaveBeenCalled();
            expect(serviceJob).not.toHaveBeenCalled();
            expect(mockHpiCreatePendingReport).not.toHaveBeenCalled();
        },
    );

    it('records a failed bank attempt only while the transaction is pending', async () => {
        mockConstructEvent.mockReturnValue({ type: 'checkout.session.async_payment_failed',
            data: { object: { id: 'cs_bank_failed', metadata: { type: 'COMMISSION', transactionId: 'txn-1' } } },
        });
        await service.handleWebhook(Buffer.from('{}'), 'sig');
        expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
            where: { id: 'txn-1', status: 'PENDING' }, data: { status: 'FAILED' },
        });
        expect(prisma.auction.update).not.toHaveBeenCalled();
    });
});
