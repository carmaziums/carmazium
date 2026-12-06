import { MarketplaceDiscovery } from './marketplace-discovery';
const network = process.env.TRADE_DISCOVERY_NETWORK_TEST === '1' ? it : it.skip;
network('reuses actual retail Postcodes.io data for GB radius, nearest and regional discovery', async () => {
    const discovery = new MarketplaceDiscovery(true);
    // Public postcode fixtures, synthetic businesses, no account/database/Google/Stripe access.
    const rows = [
        ['Birmingham', 'B19 1ES'], ['London', 'SW1A 1AA'], ['Edinburgh', 'EH1 1YZ'], ['Cardiff', 'CF10 1EP'],
    ].map(([id, businessAddress]) => ({ id, businessAddress, companyName: id, businessUserId: id, category: 'delivery' }));
    const near = await discovery.filter(rows, { nearPostcode: 'B19 1ES', radiusMiles: '5', sort: 'nearest' });
    expect(near.map(r => r.id)).toEqual(['Birmingham']);
    const ordered = await discovery.filter(rows, { nearPostcode: 'B19 1ES', sort: 'nearest' });
    expect(ordered).toHaveLength(4); expect(ordered[0].id).toBe('Birmingham'); expect(ordered.at(-1)!.id).toBe('Edinburgh');
    for (const [region, county, id] of [
        ['West Midlands', 'Birmingham', 'Birmingham'], ['London', 'Westminster', 'London'],
        ['Scotland', 'City of Edinburgh', 'Edinburgh'], ['Wales', 'Cardiff', 'Cardiff'],
    ]) expect((await discovery.filter(rows, { region, county })).map(r => r.id)).toEqual([id]);
    await expect(discovery.filter(rows, { nearPostcode: 'B99 9ZZ' })).rejects.toThrow('could not be located');
}, 40000);
