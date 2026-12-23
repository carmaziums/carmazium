import { BadRequestException, ConflictException } from '@nestjs/common';
import { CatalogueRow, MarketplaceCatalogueService, marketplaceEligibility } from './marketplace-catalogue.service';
import { draftFixture } from './marketplace-offering.test-fixture';

function row(): CatalogueRow {
    const configuration = draftFixture(); configuration.collectionCoverage = { kind: 'UK_NATIONWIDE' };
    return { id: 'revision', capabilityId: 'cap', category: 'delivery', revision: 1, configuration,
        businessUserId: 'owner', businessId: 'business', companyName: 'Synthetic visibility business', logo: null,
        businessAddress: 'Private fixture B19 1ES', capabilityStatus: 'APPROVED', verificationStatus: 'VERIFIED',
        verificationExpiresAt: new Date(Date.now() + 86400000), businessVerified: true, kycStatus: 'APPROVED',
        emailVerified: true, serviceEnabled: true, publicProfileVisible: true };
}
function setup(record = row()) {
    const db = { $queryRaw: jest.fn().mockResolvedValue([record]), $executeRaw: jest.fn(), $transaction: jest.fn() };
    db.$transaction.mockImplementation(run => run(db));
    const service = new MarketplaceCatalogueService(db as any, { get: (key: string) =>
        ['TRADEXCHANGE_MARKETPLACE_ENABLED', 'TRADEXCHANGE_ROUTE_SNAPSHOT_APPROVED'].includes(key) ? 'true' : undefined } as any);
    const route = jest.spyOn((service as any).routing, 'postcodeRoute')
        .mockImplementation(async (...args: any[]) => ({ collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic only' }));
    return { db, service, route, record };
}
const details = { collectionPostcode: 'B19 1ES', destinationPostcode: 'SW1A 1AA', vehicleType: 'CAR', vehicleCondition: 'RUNNING' };

describe('Marketplace public profile visibility', () => {
    it.each([false, undefined, null, 'true', 1])('rejects non-true visibility %p in new admission while retaining owner readiness', async value => {
        const record = { ...row(), publicProfileVisible: value } as CatalogueRow, { service, route, db } = setup(record);
        expect(marketplaceEligibility(record)).toContain('publicProfileVisibility');
        expect(await service.readiness('owner', 'revision')).toMatchObject({ eligible: false, reasons: ['publicProfileVisibility'] });
        expect(await service.list({ businessUserId: 'owner' })).toMatchObject({ items: [], total: 0 });
        await expect(service.quote('customer', 'revision', details)).rejects.toBeInstanceOf(ConflictException);
        await expect(service.lockReservationRevision(db as any, 'revision', false, details)).rejects.toBeInstanceOf(ConflictException);
        await expect(service.lockReservationRevision(db as any, 'revision', true, details)).rejects.toBeInstanceOf(ConflictException);
        expect(route).not.toHaveBeenCalled(); expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('requires the SQL visibility predicate before candidate limiting, in addition to defensive row validation', async () => {
        const { service, db } = setup(); await service.list({ businessUserId: 'owner' });
        const sql = db.$queryRaw.mock.calls[0][0].sql;
        expect(sql).toContain('u."showPublicProfile" AS "publicProfileVisible"');
        expect(sql.indexOf('AND u."showPublicProfile" = true')).toBeGreaterThan(0);
        expect(sql.indexOf('AND u."showPublicProfile" = true')).toBeLessThan(sql.indexOf('LIMIT 501'));
    });
    it('hidden profiles cannot publish, but can pause their existing publication', async () => {
        const { service, db } = setup({ ...row(), publicProfileVisible: false });
        db.$queryRaw.mockImplementation(async sql => sql.sql.includes('revision >') ? [] : [{ ...row(), publicProfileVisible: false }]);
        await expect(service.publish('owner', 'revision', 'PUBLISH')).rejects.toThrow('publicProfileVisibility');
        expect(db.$executeRaw).not.toHaveBeenCalled();
        await expect(service.publish('owner', 'revision', 'PAUSE')).resolves.toEqual({ revisionId: 'revision', published: false });
        expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    });
    it('visibility lost during routing aborts the locked quotation write', async () => {
        const { service, db, route, record } = setup();
        route.mockImplementation(async (...args: any[]) => { record.publicProfileVisible = false; return { collectionPostcode: args[0], destinationPostcode: args[1], precision: 'POSTCODE_ESTIMATE', distanceMillimetres: 1609344, attribution: 'Synthetic only' }; });
        await expect(service.quote('customer', 'revision', details)).rejects.toThrow('eligibility changed');
        expect(route).toHaveBeenCalledTimes(1); expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('hidden comparison candidates never trigger routing or contribute a price', async () => {
        const { service, route } = setup({ ...row(), publicProfileVisible: false });
        expect(await service.compare({ category: 'delivery', ...details })).toMatchObject({ items: [], total: 0 });
        expect(route).not.toHaveBeenCalled();
    });
    it('existing-booking resolver ignores only the new visibility requirement', async () => {
        const { service, db, record } = setup({ ...row(), publicProfileVisible: false });
        await expect(service.lockExistingBookingRevision(db as any, 'revision', 'owner')).resolves.toBe(record);
        record.emailVerified = false;
        await expect(service.lockExistingBookingRevision(db as any, 'revision', 'owner')).rejects.toBeInstanceOf(ConflictException);
        record.emailVerified = true; record.verificationExpiresAt = new Date(0);
        await expect(service.lockExistingBookingRevision(db as any, 'revision', 'owner')).rejects.toBeInstanceOf(ConflictException);
    });
    it('the historical visibility exception does not bypass other eligibility failures', () => {
        const record = { ...row(), publicProfileVisible: false };
        for (const patch of [{ businessVerified: false }, { kycStatus: 'PENDING' }, { capabilityStatus: 'SUSPENDED' },
            { verificationStatus: 'REVERIFICATION_REQUIRED' }, { serviceEnabled: false }]) {
            expect(marketplaceEligibility({ ...record, ...patch }, new Date(), false, false).length).toBeGreaterThan(0);
        }
    });
});
