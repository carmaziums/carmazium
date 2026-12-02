import { NotFoundException } from '@nestjs/common';
import { MarketplaceOfferingsService } from './marketplace-offerings.service';

describe('Provider draft feature flag', () => {
    it.each([undefined, false, true, 'false', 'TRUE', '1'])('fails closed for %p before any database access', async flag => {
        const db = { $queryRaw: jest.fn(), $transaction: jest.fn() };
        const service = new MarketplaceOfferingsService(db as any, { get: () => flag } as any);
        await expect(service.listMine('owner')).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.save('owner', 'capability', 'delivery', {})).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.saveTransport('owner', 'capability', {})).rejects.toBeInstanceOf(NotFoundException);
        expect(db.$queryRaw).not.toHaveBeenCalled(); expect(db.$transaction).not.toHaveBeenCalled();
    });
});
