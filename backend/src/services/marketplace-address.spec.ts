import { requireMarketplaceAddress, resolvedAddressMatchesPostcode } from './marketplace-address';
describe('Private full-address quotation validation', () => {
    it('keeps the address and normalises harmless spacing', () => {
        expect(requireMarketplaceAddress('  10 Example Road,  Birmingham b191es  ', 'B19 1ES', 'Collection address')).toBe('10 Example Road, Birmingham b191es');
        expect(requireMarketplaceAddress('10 Example Road, Birmingham B19 1ES, United Kingdom', 'B19 1ES', 'Collection address')).toContain('United Kingdom');
    });
    it.each([undefined, {}, '', 'B19 1ES', '10 Example Road SW1A 1AA', '10 Example Road B19 1ES|London SW1A 1AA', '10 Example Road\nB19 1ES', '10 Example Road B19 1ES and another place', '10 Example Road B19 1ES, SW1A 1AA', 'x'.repeat(301)])('rejects missing, ambiguous or mismatched address %s', value => {
        expect(() => requireMarketplaceAddress(value, 'B19 1ES', 'Collection address')).toThrow();
    });
    it('requires the routing provider to resolve the intended postcode', () => {
        expect(resolvedAddressMatchesPostcode('10 Example Road, Birmingham B19 1ES, UK', 'B19 1ES')).toBe(true);
        for (const value of [undefined, 'Birmingham, UK', 'London SW1A 1AA, UK', 'B19 1ES / B19 2AA']) expect(resolvedAddressMatchesPostcode(value, 'B19 1ES')).toBe(false);
    });
});
