import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { UpdateListingDto } from './update-listing.dto';

describe('UpdateListingDto protected fields', () => {
    const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: {
            enableImplicitConversion: true,
        },
    });

    const transform = (payload: Record<string, unknown>) =>
        pipe.transform(payload, {
            type: 'body',
            metatype: UpdateListingDto,
            data: '',
        });

    it.each([
        ['status', 'ACTIVE'],
        ['listingType', 'AUCTION'],
        ['badgeTier', 'PREMIUM'],
        ['auctionStartTime', new Date(Date.now() + 60_000).toISOString()],
        ['auctionReservePrice', 9000],
        ['auctionMinIncrement', 100],
        ['auctionBuyItNowPrice', 12000],
        ['auctionStartingBid', 7000],
        ['damageModelIntent', 'V2_FRESH'],
        ['damageSchemaVersion', 2],
        ['damageModelId', 'motorcycle-v1'],
    ])('rejects seller PATCH payloads containing protected field %s', async (field, value) => {
        await expect(
            transform({
                title: 'Updated vehicle title',
                [field]: value,
            }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('still accepts ordinary seller-editable fields', async () => {
        await expect(
            transform({ title: 'Updated vehicle title' }),
        ).resolves.toMatchObject({ title: 'Updated vehicle title' });
    });
    it.each(['', '   '])('accepts blank optional emissions standard from legacy clients (%j)', async euroStandard => {
        const result = await transform({ title: 'Updated vehicle title', euroStandard });
        expect(result.euroStandard).toBeUndefined();
        expect(result.title).toBe('Updated vehicle title');
    });
    it.each(['EURO_4', 'EURO_5', 'EURO_6', 'EURO_6D'])('preserves valid emissions standard %s', async euroStandard => {
        await expect(transform({ euroStandard })).resolves.toMatchObject({ euroStandard });
    });
    it('rejects unknown nonblank emissions classifications', async () => {
        await expect(transform({ euroStandard: 'UNKNOWN' })).rejects.toBeInstanceOf(BadRequestException);
    });
});
