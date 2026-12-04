import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { purchaseSource, resolveMarketplacePurchase, samePurchaseSource } from './marketplace-purchase';
const auctionId = '11111111-1111-4111-8111-111111111111', offerId = '22222222-2222-4222-8222-222222222222';
const source = { sourceAuctionId: auctionId };
const listing = () => ({ id: 'listing', title: 'Selected car', vrm: 'ab12 cde', deletedAt: null, status: 'SOLD', sale: { buyerId: 'buyer' }, vehicle: null });
const auction = () => ({ id: auctionId, winnerId: 'buyer', deletedAt: null, status: 'ENDED', buyerFeePaid: true, buyerRefusedAt: null, sellerBonusReleased: false, listing: listing() });
describe('marketplace purchase identity', () => {
    it.each([null, '', 'bad', [], 3])('rejects an invalid explicit source: %p', value => expect(() => purchaseSource({ sourceAuctionId: value })).toThrow(BadRequestException));
    it('rejects mixed sources and retains exactly one source', () => {
        expect(() => purchaseSource({ sourceAuctionId: auctionId, sourceOfferId: offerId })).toThrow(BadRequestException);
        expect(purchaseSource(source)).toEqual(source);
        expect(purchaseSource({})).toEqual({});
        expect(samePurchaseSource({ sourceAuctionId: auctionId, sourceOfferId: null }, source)).toBe(true);
        expect(samePurchaseSource({ sourceAuctionId: auctionId, sourceOfferId: null }, {})).toBe(false);
    });
    it('uses canonical listing identity and keeps the auction relationship', async () => {
        const db = { auction: { findUnique: jest.fn().mockResolvedValue(auction()) } } as any;
        expect(await resolveMarketplacePurchase(db, 'buyer', 'INSPECTION', source, 'listing')).toEqual({
            ...source, listingId: 'listing', vehicleRegistration: 'AB12CDE', vehicleDetails: 'Selected car',
        });
    });
    it.each([
        ['winnerId', 'another', ForbiddenException], ['deletedAt', new Date(), ConflictException],
        ['status', 'ACTIVE', ConflictException], ['buyerFeePaid', false, ConflictException],
        ['buyerRefusedAt', new Date(), ConflictException], ['sellerBonusReleased', true, ConflictException],
    ])('rejects ineligible inspection: %s', async (key, value, error) => {
        const row = { ...auction(), [key as string]: value };
        await expect(resolveMarketplacePurchase({ auction: { findUnique: async () => row } } as any, 'buyer', 'INSPECTION', source, 'listing')).rejects.toBeInstanceOf(error as any);
    });
    it.each([
        ['sale', null, ForbiddenException], ['sale', { buyerId: 'another' }, ForbiddenException],
        ['status', 'ACTIVE', ConflictException], ['deletedAt', new Date(), ConflictException],
    ])('rejects an ineligible auction listing: %s', async (key, value, error) => {
        const row = auction(); (row.listing as any)[key as string] = value;
        await expect(resolveMarketplacePurchase({ auction: { findUnique: async () => row } } as any, 'buyer', 'DELIVERY', source, 'listing')).rejects.toBeInstanceOf(error as any);
    });
    it('rejects another listing and missing purchases without exposing metadata', async () => {
        const db = { auction: { findUnique: async () => auction() } } as any;
        await expect(resolveMarketplacePurchase(db, 'buyer', 'DELIVERY', source, 'different')).rejects.toBeInstanceOf(ConflictException);
        await expect(resolveMarketplacePurchase({ auction: { findUnique: async () => null } } as any, 'buyer', 'DELIVERY', source)).rejects.toBeInstanceOf(NotFoundException);
        await expect(resolveMarketplacePurchase(db, 'employee', 'DELIVERY', source)).rejects.toBeInstanceOf(ForbiddenException);
    });
    it('allows transport after approved handover without granting inspection eligibility', async () => {
        const row = { ...auction(), sellerBonusReleased: true };
        expect((await resolveMarketplacePurchase({ auction: { findUnique: async () => row } } as any, 'buyer', 'DELIVERY', source)).sourceAuctionId).toBe(auctionId);
    });
    it('accepts retail transport only for the accepted buyer and current listing', async () => {
        const row = { buyerId: 'buyer', status: 'ACCEPTED', listing: { ...listing(), status: 'OFFER_ACCEPTED', sale: null as any } };
        const db = { offer: { findUnique: async () => row } } as any, retail = { sourceOfferId: offerId };
        expect((await resolveMarketplacePurchase(db, 'buyer', 'DELIVERY', retail)).sourceOfferId).toBe(offerId);
        await expect(resolveMarketplacePurchase(db, 'buyer', 'INSPECTION', retail)).rejects.toBeInstanceOf(BadRequestException);
        await expect(resolveMarketplacePurchase(db, 'another', 'DELIVERY', retail)).rejects.toBeInstanceOf(ForbiddenException);
        row.listing.sale = { buyerId: 'another' };
        await expect(resolveMarketplacePurchase(db, 'buyer', 'DELIVERY', retail)).rejects.toBeInstanceOf(ForbiddenException);
        row.listing.sale = null; row.status = 'REJECTED';
        await expect(resolveMarketplacePurchase(db, 'buyer', 'DELIVERY', retail)).rejects.toBeInstanceOf(ConflictException);
    });
});
