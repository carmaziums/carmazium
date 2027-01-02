import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { ImportListingDto } from './import-listing.dto';

describe('ImportListingDto', () => {
    const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
    });
    const base = { url: 'https://example.test/advert', price: 25000, vrm: 'ZZ01SYN' };
    const transform = (fields: Record<string, unknown> = {}) => pipe.transform({ ...base, ...fields }, {
        type: 'body', metatype: ImportListingDto, data: '',
    });

    it('accepts the unchanged legacy request and historical numeric price strings', async () => {
        const result = await transform({ price: '25000', badgeTier: 'BASIC', title: 'Imported vehicle' });
        expect(result).toMatchObject({ ...base, badgeTier: 'BASIC', title: 'Imported vehicle' });
        expect(result.vehicleType).toBeUndefined();
        expect(result.bodyType).toBeUndefined();
        expect(result.damageModelIntent).toBeUndefined();
    });

    it.each([
        { vehicleType: 'MOTORCYCLE' },
        { vehicleType: 'CAR', bodyType: 'MOTORHOME' },
        { vehicleType: 'HGV', bodyType: 'HGV_REFRIGERATED' },
    ])('retains explicit confirmed classification %j', async fields => {
        expect(await transform({ ...fields, damageModelIntent: 'V2_FRESH' }))
            .toMatchObject({ ...base, ...fields, damageModelIntent: 'V2_FRESH' });
    });

    it.each([
        { vehicleType: null }, { vehicleType: 'motorcycle' }, { vehicleType: 'BOAT' },
        { vehicleType: ['CAR'] }, { vehicleType: { name: 'CAR' } },
        { bodyType: null }, { bodyType: 'motorhome' }, { bodyType: 'UNKNOWN' },
        { bodyType: ['VAN'] }, { bodyType: { name: 'VAN' } },
        { damageModelIntent: null }, { damageModelIntent: 'FRESH' },
        { damageSchemaVersion: 2 }, { damageModelId: 'motorcycle-v1' },
        { reusedExistingDraft: false },
    ])('rejects malformed or server-owned import fields %j', async fields => {
        await expect(transform(fields)).rejects.toBeInstanceOf(BadRequestException);
    });
});
