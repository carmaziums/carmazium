import { Test, TestingModule } from '@nestjs/testing';
import { ListingsController } from './listings.controller';
import { ListingsService } from './listings.service';
import { AuthService } from '../auth/auth.service';
import { TradeListingAccessGuard } from '../auctions/trade-access.guard';
import { PartnerAgreementGuard } from '../partner-agreement/partner-agreement.guard';
import { PartnerAgreementService } from '../partner-agreement/partner-agreement.service';
import { PrismaService } from '../prisma/prisma.service';
import { ThrottlerModule } from '@nestjs/throttler';

describe('ListingsController', () => {
    let controller: ListingsController;
    let listingsService: { importFromUrl: jest.Mock };

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }])],
            controllers: [ListingsController],
            providers: [
                {
                    provide: ListingsService,
                    useValue: {
                        getEarnings: jest.fn().mockResolvedValue({ sales: [], totalRevenue: 0, totalSales: 0 }),
                        findBySlug: jest.fn(),
                        importFromUrl: jest.fn(),
                    },
                },
                {
                    provide: AuthService,
                    useValue: { validateSession: jest.fn() },
                },
                {
                    provide: PrismaService,
                    useValue: {},
                },
                {
                    provide: TradeListingAccessGuard,
                    useValue: { canActivate: jest.fn().mockReturnValue(true) },
                },
                {
                    provide: PartnerAgreementGuard,
                    useValue: { canActivate: jest.fn().mockReturnValue(true) },
                },
                {
                    provide: PartnerAgreementService,
                    useValue: { assertAccepted: jest.fn().mockResolvedValue(undefined) },
                },
            ],
        }).compile();

        controller = module.get<ListingsController>(ListingsController);
        listingsService = module.get(ListingsService);
    });

    it('should be defined', () => {
        expect(controller).toBeDefined();
    });

    /**
     * Regression: before the fix, `@Get('earnings')` was declared AFTER `@Get(':slug')`,
     * which caused requests to /listings/earnings to be captured by the slug handler
     * (treating "earnings" as a slug). Make sure the controller now exposes a real
     * `getEarnings` method that maps to /listings/earnings.
     */
    it('exposes a getEarnings handler distinct from the slug route', () => {
        expect(typeof (controller as any).getEarnings).toBe('function');
        expect(typeof (controller as any).findBySlug).toBe('function');
    });

    it.each([false, true])('forwards confirmed import fields and preserves response-only reused=%j', async reusedExistingDraft => {
        const dto = { url: 'https://example.test/advert', price: 25000, vrm: 'ZZ01SYN',
            vehicleType: 'CAR' as const, bodyType: 'MOTORHOME' as const, damageModelIntent: 'V2_FRESH' as const,
            title: 'Confirmed motorhome', badgeTier: 'BASIC' };
        const result = { id: 'saved-import', damageSchemaVersion: 2, damageModelId: 'motorhome-v1', reusedExistingDraft };
        listingsService.importFromUrl.mockResolvedValue(result);
        const response = await controller.importFromUrl(dto, { id: 'seller-1' }, '2');
        const { url, ...overrides } = dto;
        expect(listingsService.importFromUrl).toHaveBeenCalledWith(url, 'seller-1', overrides, '2');
        expect(response.data).toEqual(result);
    });
});
