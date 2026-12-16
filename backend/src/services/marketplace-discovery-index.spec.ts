import { Prisma } from '@prisma/client';
import { MarketplaceDiscovery } from './marketplace-discovery';
import { indexedDiscoveryRows, refreshDiscoveryIndex, discoveryLocationPredicate } from './marketplace-discovery-index';

describe('Private indexed discovery boundaries', () => {
    const discovery = () => new MarketplaceDiscovery(true, { post: jest.fn() } as any);
    it('rejects malformed or NI refresh postcodes before any external request', async () => {
        const http = { post: jest.fn() }; const d = new MarketplaceDiscovery(true, http as any);
        for (const p of ['BT1 1AA', 'b191es', 'invalid']) await expect(d.resolvePostcodes([p])).rejects.toThrow();
        expect(http.post).not.toHaveBeenCalled();
    });
    it('refreshes one shared-profile cache record, including negative NI/missing bases, without sending them externally', async () => {
        const d = discovery(); const resolve = jest.spyOn(d, 'resolvePostcodes').mockResolvedValue(new Map());
        const db = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'a', businessAddress: 'BT1 1AA' }, { id: 'b', businessAddress: null }]), $executeRaw: jest.fn().mockResolvedValue(1) };
        expect(await refreshDiscoveryIndex(db as any, d, '', 2)).toEqual({ scanned: 2, written: 2, nextCursor: 'b' });
        expect(resolve).toHaveBeenCalledWith([]);
        expect(db.$executeRaw).toHaveBeenCalledTimes(2);
        expect(db.$executeRaw.mock.calls[0][0].text).toContain('md5(COALESCE');
        expect(db.$executeRaw.mock.calls[0][0].values).not.toContain('BT1 1AA');
    });
    it('does not write if lookup fails and reports address-change races as unwritten', async () => {
        const d = discovery(), db = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'a', businessAddress: 'B19 1ES' }]), $executeRaw: jest.fn().mockResolvedValue(0) };
        const resolve = jest.spyOn(d, 'resolvePostcodes').mockRejectedValueOnce(new Error('offline'));
        await expect(refreshDiscoveryIndex(db as any, d)).rejects.toThrow('offline');
        expect(db.$executeRaw).not.toHaveBeenCalled();
        resolve.mockResolvedValueOnce(new Map());
        expect(await refreshDiscoveryIndex(db as any, d)).toMatchObject({ scanned: 1, written: 0, nextCursor: null });
    });
    it.each([0, 101, 1.5, NaN])('rejects an unbounded refresh budget %s', async n => {
        await expect(refreshDiscoveryIndex({} as any, discovery(), '', n)).rejects.toThrow('1–100');
    });
    it('fails closed for incomplete caches and conceals database connection errors', async () => {
        const db = { $queryRaw: jest.fn().mockResolvedValueOnce([{ ready: false, rows: [] }]).mockRejectedValueOnce(new Error('postgres://secret')) };
        for (let i = 0; i < 2; i++) await expect(indexedDiscoveryRows(db as any, discovery(), { region: 'London' }, Prisma.sql`SELECT 1`, Prisma.sql`FROM example`, Prisma.sql`true`)).rejects.toThrow('location index needs refreshing');
    });
    it('does not interpret an unresolved search origin as an unlimited search', async () => {
        const d = discovery(); jest.spyOn(d, 'resolvePostcodes').mockResolvedValue(new Map());
        const db = { $queryRaw: jest.fn() };
        await expect(indexedDiscoveryRows(db as any, d, { nearPostcode: 'B99 9ZZ' }, Prisma.empty, Prisma.empty, Prisma.empty)).rejects.toThrow('could not be located');
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });
    it('uses parameters for administrative names and indexed conservative bounds plus exact distance', () => {
        const d = discovery(); const p = discoveryLocationPredicate(d.parse({ latitude: '52.5', longitude: '-1.9', radiusMiles: '5', region: "x' OR true --" }), { latitude: 52.5, longitude: -1.9 });
        expect(p.text).toContain('g.latitude BETWEEN'); expect(p.text).toContain('atan2');
        expect(p.text).not.toContain("x' OR true"); expect(p.values).toContain("x' OR true --");
    });
});
