import { parseOfferingConfiguration, parseTransportSettings } from './marketplace-offering-config';
import { draftFixture } from './marketplace-offering.test-fixture';
describe('Shared transportation configuration', () => {
    const settings = () => ({ defaults: draftFixture(), overrides: { recovery: { pricing: { ...draftFixture().pricing!, basePence: 5000 } } } });
    it('retains shared defaults separately from explicit service-specific overrides', () => {
        const input = settings(), parsed = parseTransportSettings(input);
        input.defaults.pricing!.minimumPence = 123;
        expect(parsed.defaults.pricing!.minimumPence).toBe(5000);
        expect(parsed.overrides.recovery!.pricing!.basePence).toBe(5000);
        expect(parsed.overrides.collection).toBeUndefined();
        expect(parseOfferingConfiguration('delivery', { ...draftFixture(), transportSettings: parsed }).transportSettings).toEqual(parsed);
    });
    it('rejects identity, publication and unsupported nested fields', () => {
        for (const overrides of [{ inspection: {} }, { recovery: { published: true } }, { delivery: { capabilityId: 'other' } }, { recovery: { pricing: { ...draftFixture().pricing!, basePence: -1 } } }]) {
            expect(() => parseTransportSettings({ defaults: draftFixture(), overrides })).toThrow();
        }
        expect(() => parseTransportSettings({ ...settings(), published: true })).toThrow();
        expect(() => parseTransportSettings({ defaults: { ...draftFixture(), transportSettings: settings() }, overrides: {} })).toThrow();
        expect(() => parseOfferingConfiguration('collection', { ...draftFixture(), transportSettings: settings() })).toThrow();
    });
});
