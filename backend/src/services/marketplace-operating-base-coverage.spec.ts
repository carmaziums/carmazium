import { ConflictException } from '@nestjs/common';
import { assertQuotationOperatingBase, coversOfferingLocation, operatingBaseStamp } from './marketplace-operating-base-coverage';
import { draftFixture } from './marketplace-offering.test-fixture';
import type { ApprovedOperatingBase } from './business-operating-base.service';

const base: ApprovedOperatingBase = { businessId: 'synthetic-business', submissionId: 'synthetic-submission',
    revision: 7, point: { latitude: 52.49, longitude: -1.91, accuracyMetres: 10 } };
const coverage = { kind: 'BASE_RADIUS' as const, miles: 10 };
const inside = { postcode: 'B19 1ES', point: { latitude: 52.495, longitude: -1.9 } };
const outside = { postcode: 'SW1A 1AA', point: { latitude: 51.50, longitude: -0.14 } };

describe('Operating-base admission fails closed before price or reservation', () => {
    it('keeps valid postcode browsing provisional while requiring actual property coverage', () => {
        expect(coversOfferingLocation(coverage, { postcode: outside.postcode }, base, true)).toBe(true);
        expect(coversOfferingLocation(coverage, outside, base)).toBe(false);
        expect(coversOfferingLocation(coverage, inside, base)).toBe(true);
        expect(coversOfferingLocation(coverage, { postcode: inside.postcode }, base)).toBe(false);
    });

    it.each(['', 'not a postcode', 'ZZ99 9ZZ'])('does not treat invalid postcode %s as a provisional candidate', postcode => {
        expect(coversOfferingLocation(coverage, { postcode }, base, true)).toBe(false);
    });

    it.each([0, -1, 1.5, NaN, Infinity, 1001])('rejects an invalid configured radius (%s) even provisionally', miles => {
        expect(coversOfferingLocation({ ...coverage, miles }, inside, base, true)).toBe(false);
        expect(coversOfferingLocation({ ...coverage, miles }, inside, base)).toBe(false);
    });

    const malformed = [
        { ...base, point: { ...base.point, latitude: NaN } },
        { ...base, point: { ...base.point, longitude: 3 } },
        { ...base, point: { ...base.point, accuracyMetres: 101 } },
        { ...base, point: { ...base.point, accuracyMetres: 0 } },
        { ...base, revision: 0 }, { ...base, revision: 2147483648 },
        { ...base, submissionId: '' }, { ...base, businessId: ' synthetic-business' },
    ];
    it.each(malformed)('rejects malformed operating-base evidence for both coverage paths and new admissions (%j)', invalid => {
        expect(coversOfferingLocation(coverage, inside, invalid, true)).toBe(false);
        expect(coversOfferingLocation(coverage, inside, invalid)).toBe(false);
        const configuration = draftFixture(); configuration.collectionCoverage = coverage;
        expect(() => assertQuotationOperatingBase({ category: 'delivery', configuration,
            businessId: invalid.businessId, operatingBase: invalid }, { operatingBaseAuthority: operatingBaseStamp(invalid) }))
            .toThrow(ConflictException);
    });

    it('accepts current base with matching immutable stamp; rejects changed revision', () => {
        const configuration = draftFixture(); configuration.collectionCoverage = coverage;
        const input = { category: 'delivery' as const, configuration, businessId: base.businessId, operatingBase: base };
        expect(() => assertQuotationOperatingBase(input, { operatingBaseAuthority: operatingBaseStamp(base) })).not.toThrow();
        expect(() => assertQuotationOperatingBase(input, { operatingBaseAuthority: operatingBaseStamp({ ...base, revision: 6 }) }))
            .toThrow(ConflictException);
    });

    it('does not impose operating-base evidence on independent non-radius services', () => {
        const configuration = draftFixture();
        configuration.collectionCoverage = { kind: 'UK_NATIONWIDE' };
        configuration.destinationCoverage = { kind: 'POSTCODE_AREAS', areas: ['SW'] };
        expect(coversOfferingLocation(configuration.collectionCoverage, inside)).toBe(true);
        expect(coversOfferingLocation(configuration.destinationCoverage, outside)).toBe(true);
        expect(() => assertQuotationOperatingBase({ category: 'delivery', configuration, businessId: base.businessId }, {})).not.toThrow();
    });
});
