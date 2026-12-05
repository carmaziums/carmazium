import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { MarketplaceSavedProvidersService, savedProviderId } from './marketplace-saved-providers.service';
import { MarketplaceCatalogueService } from './marketplace-catalogue.service';
const actor = '10000000-0000-4000-8000-000000000001', business = '20000000-0000-4000-8000-000000000001';
function fixture() {
    const db: any = { $queryRaw: jest.fn(async (sql: any) => sql.sql.includes('COUNT(*)') ? [{ count: 0n }]
        : sql.sql.includes('FROM users') ? [{ id: actor }] : []), $executeRaw: jest.fn(async () => 1) };
    db.$transaction = jest.fn((run: any) => run(db));
    const catalogue = { lockSaveableBusiness: jest.fn(), list: jest.fn(), compare: jest.fn() };
    const config = { get: jest.fn(() => 'true') };
    return { db, catalogue, config, saved: new MarketplaceSavedProvidersService(db, config as any, catalogue as any) };
}
describe('Personal saved providers', () => {
    it.each([null, undefined, '', 'business', actor.toUpperCase().replace('1000', 'ABCD'), '../' + business, 1, {}])('rejects noncanonical identifier %p', id => {
        expect(savedProviderId(id)).toBe(false);
    });
    it.each([{}, null, [], { expectedActorId: actor, savedByActorId: actor }, { expectedActorId: 'owner' }, { expectedActorId: actor, workspace: 'dealer:other' }])(
        'requires the exact actor-only mutation shape %p', async body => {
            const f = fixture();
            await expect(f.saved.save(actor, business, body)).rejects.toBeInstanceOf(BadRequestException);
            await expect(f.saved.remove(actor, business, body)).rejects.toBeInstanceOf(BadRequestException);
            expect(f.db.$transaction).not.toHaveBeenCalled();
        });
    it('checks the actor before even idempotent requests and never accepts employer authority', async () => {
        const f = fixture(), body = { expectedActorId: business };
        await expect(f.saved.save(actor, business, body)).rejects.toBeInstanceOf(ConflictException);
        await expect(f.saved.remove(actor, business, body)).rejects.toBeInstanceOf(ConflictException);
        expect(f.db.$queryRaw).not.toHaveBeenCalled();
    });
    it('keeps the established marketplace gate and rejects deleted actors', async () => {
        const f = fixture(); f.config.get.mockReturnValue('false');
        await expect(f.saved.ids(actor)).rejects.toBeInstanceOf(NotFoundException);
        expect(f.db.$queryRaw).not.toHaveBeenCalled();
        f.config.get.mockReturnValue('true'); f.db.$queryRaw.mockResolvedValue([]);
        await expect(f.saved.save(actor, business, { expectedActorId: actor })).rejects.toBeInstanceOf(NotFoundException);
        expect(f.catalogue.lockSaveableBusiness).not.toHaveBeenCalled();
    });
    it('never accepts client actor scope through ids query or catalogue filters', async () => {
        const f = fixture();
        await expect(f.saved.ids(actor, { savedByActorId: business })).rejects.toBeInstanceOf(BadRequestException);
        const catalogue = new MarketplaceCatalogueService(f.db, f.config as any);
        await expect(catalogue.list({ savedByActorId: actor } as any)).rejects.toBeInstanceOf(BadRequestException);
        await expect(catalogue.compare({ savedByActorId: actor })).rejects.toBeInstanceOf(BadRequestException);
        expect(f.db.$queryRaw).not.toHaveBeenCalled();
    });
    it('returns only canonical own business IDs, without copying provider properties', async () => {
        const f = fixture(); f.db.$queryRaw.mockResolvedValueOnce([{ id: actor }]).mockResolvedValueOnce([{ businessId: business, companyName: 'must not leak' }]);
        expect(await f.saved.ids(actor)).toEqual({ businessIds: [business] });
        expect(f.db.$queryRaw.mock.calls[1][0].values).toContain(actor);
    });
    it('idempotent saved PUT does not require an unavailable provider or another capacity slot', async () => {
        const f = fixture(); f.db.$queryRaw.mockResolvedValueOnce([{ id: actor }]).mockResolvedValueOnce([{ businessId: business }]);
        expect(await f.saved.save(actor, business, { expectedActorId: actor })).toEqual({ businessId: business, saved: true });
        expect(f.catalogue.lockSaveableBusiness).not.toHaveBeenCalled(); expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('requires current locked eligibility before a new insert', async () => {
        const f = fixture(); f.catalogue.lockSaveableBusiness.mockRejectedValue(new NotFoundException());
        await expect(f.saved.save(actor, business, { expectedActorId: actor })).rejects.toBeInstanceOf(NotFoundException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('rejects the 501st bookmark before target lookup', async () => {
        const f = fixture(); f.db.$queryRaw.mockImplementation(async (sql: any) => sql.sql.includes('COUNT(*)') ? [{ count: 500n }] : sql.sql.includes('FROM users') ? [{ id: actor }] : []);
        await expect(f.saved.save(actor, business, { expectedActorId: actor })).rejects.toBeInstanceOf(ConflictException);
        expect(f.catalogue.lockSaveableBusiness).not.toHaveBeenCalled(); expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('remove is idempotent and has no provider-eligibility dependency', async () => {
        const f = fixture();
        expect(await f.saved.remove(actor, business, { expectedActorId: actor })).toEqual({ businessId: business, saved: false });
        expect(f.catalogue.lockSaveableBusiness).not.toHaveBeenCalled();
        expect(f.db.$executeRaw.mock.calls[0][0].values).toEqual([actor, business]);
    });
    it('passes only authenticated actor scope internally to list and comparison', async () => {
        const f = fixture(), query = { category: 'delivery' }, body = { category: 'inspection' };
        await f.saved.list(actor, query); await f.saved.compare(actor, body);
        expect(f.catalogue.list).toHaveBeenCalledWith(query, actor);
        expect(f.catalogue.compare).toHaveBeenCalledWith(body, actor);
    });
    it('filters SQL membership before candidate limiting and never changes the public query', async () => {
        const f = fixture(); f.db.$queryRaw.mockResolvedValue([]);
        const catalogue = new MarketplaceCatalogueService(f.db, f.config as any);
        await catalogue.list({}, actor);
        const sql = f.db.$queryRaw.mock.calls[0][0];
        expect(sql.sql.indexOf('FROM saved_marketplace_providers')).toBeLessThan(sql.sql.indexOf('LIMIT 501'));
        expect(sql.values).toContain(actor);
        f.db.$queryRaw.mockClear(); await catalogue.list({});
        expect(f.db.$queryRaw.mock.calls[0][0].sql).not.toContain('FROM saved_marketplace_providers');
    });
});
