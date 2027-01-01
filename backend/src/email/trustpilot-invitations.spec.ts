import { queueTrustpilotSaleCompletion, queueTrustpilotAdminSold, trustpilotEmailHash, trustpilotAfsConfig, trustpilotAfsHtml, trustpilotRecipientExclusion, TrustpilotRecipient } from './trustpilot-invitations';
import { TrustpilotInvitationsService } from './trustpilot-invitations.service';

const keys = ['TRUSTPILOT_AFS_ENABLED', 'TRUSTPILOT_AFS_EMAIL', 'TRUSTPILOT_EXCLUDED_EMAILS', 'TRUSTPILOT_EXCLUDED_USER_IDS'];
const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
const enable = () => {
    process.env.TRUSTPILOT_AFS_ENABLED = 'true';
    process.env.TRUSTPILOT_AFS_EMAIL = 'synthetic-route@invite.trustpilot.com';
};
const customer: TrustpilotRecipient = {
    id: 'customer-1', email: 'customer@customer-mail.co.uk', firstName: 'Alex',
    role: 'SELLER', deletedAt: null, isEmailVerified: true, preferences: {},
};
beforeEach(() => { for (const key of keys) delete process.env[key]; });
afterEach(() => { for (const key of keys) saved[key] === undefined ? delete process.env[key] : process.env[key] = saved[key]; });

describe('Trustpilot configuration and customer eligibility', () => {
    it('is disabled until explicitly configured with the official private AFS destination', () => {
        expect(trustpilotAfsConfig()).toBeNull();
        process.env.TRUSTPILOT_AFS_ENABLED = 'true';
        for (const address of ['', 'owner@carmazium.com', 'x@invite.trustpilot.com.attacker.test', 'x@invite.trustpilot.com\r\nBcc: x@evil.test']) {
            process.env.TRUSTPILOT_AFS_EMAIL = address;
            expect(trustpilotAfsConfig()).toBeNull();
        }
        enable(); expect(trustpilotAfsConfig()?.address).toBe(process.env.TRUSTPILOT_AFS_EMAIL);
    });
    it.each(['info@carmazium.com', 'sales@sub.carmazium.com', 'sales@pulsecars.co.uk', 'afaqiftikhar@gmail.com', 'carmaziums@gmail.com'])('excludes known internal address %s', email => {
        expect(trustpilotRecipientExclusion({ ...customer, email })).toBe('internal-account');
    });
    it.each(['a@example.com', 'a@example.net', 'a@example.org', 'a@invalid.example', 'a@company.test', 'a@company.invalid'])('excludes synthetic destination %s', email => {
        expect(trustpilotRecipientExclusion({ ...customer, email })).toBe('test-account');
    });
    it('uses exact configured exclusions without guessing from genuine customer names', () => {
        expect(trustpilotRecipientExclusion({ ...customer, email: 'test.driver@customer-mail.co.uk' })).toBeNull();
        process.env.TRUSTPILOT_EXCLUDED_EMAILS = ' other@customer-mail.co.uk, CUSTOMER@customer-mail.co.uk ';
        expect(trustpilotRecipientExclusion(customer)).toBe('excluded-account');
        delete process.env.TRUSTPILOT_EXCLUDED_EMAILS;
        process.env.TRUSTPILOT_EXCLUDED_USER_IDS = customer.id;
        expect(trustpilotRecipientExclusion(customer)).toBe('excluded-account');
    });
    it.each([
        [{ role: 'ADMIN' }, 'internal-account'], [{ deletedAt: new Date() }, 'account-unavailable'],
        [{ isEmailVerified: false }, 'email-unverified'], [{ email: 'not an email' }, 'invalid-email'],
        [{ preferences: { notifications: { email: false } } }, 'email-preferences'],
        [{ preferences: { notifications: { muteAll: true } } }, 'email-preferences'],
    ])('respects account and email preference exclusions', (patch, reason) => {
        expect(trustpilotRecipientExclusion({ ...customer, ...patch })).toBe(reason);
    });
    it('accepts an eligible verified customer without checking sale success or satisfaction', () => {
        expect(trustpilotRecipientExclusion(customer)).toBeNull();
    });
    it('sends exactly three JSON fields and safely escapes a script terminator in a name', () => {
        const firstName = 'Alex </script><img src=x onerror=alert(1)> & "friend"';
        const html = trustpilotAfsHtml({ ...customer, firstName }, 'carmazium-sale-sale-1-seller');
        const json = html.match(/<script type="application\/json\+trustpilot">(.*?)<\/script>/)?.[1];
        expect(JSON.parse(json!)).toEqual({ recipientEmail: customer.email, recipientName: firstName, referenceId: 'carmazium-sale-sale-1-seller' });
        expect(html.match(/<\/script>/g)).toHaveLength(1);
        expect(html).not.toContain('<img');
        expect(html).not.toMatch(/vehicle|price|payment|attachment|bcc/i);
    });
});


const buyer: TrustpilotRecipient = { ...customer, id: 'buyer-1', email: 'buyer@customer-mail.co.uk', firstName: 'Robin', role: 'USER' };
function completedSale(patch: Record<string, unknown> = {}): any {
    return { id: 'sale-1', listingId: 'listing-1', sellerId: customer.id, buyerId: buyer.id,
        buyerName: null, buyerEmail: null, createdAt: new Date('2026-12-31T12:00:00Z'),
        listing: { sellerId: customer.id, status: 'SOLD', type: 'CLASSIFIED', deletedAt: null, auction: null }, ...patch };
}
function transaction(sale = completedSale()): any {
    return {
        sale: { findUnique: jest.fn().mockResolvedValue(sale) },
        saleCancellationRequest: { findFirst: jest.fn().mockResolvedValue(null) },
        analyticsEvent: { findFirst: jest.fn().mockResolvedValue(null) },
        user: {
            findUnique: jest.fn().mockImplementation(async ({ where }: any) => where.id === customer.id ? customer : buyer),
            findMany: jest.fn().mockResolvedValue([]),
        },
        $executeRaw: jest.fn().mockResolvedValue(1),
    };
}
function auctionSale(): any {
    const sale = completedSale();
    sale.listing = { ...sale.listing, type: 'AUCTION', auction: {
        status: 'ENDED', deletedAt: null, winnerId: buyer.id, buyerFeePaid: true, buyerFeeTransactionId: 'fee-1',
        buyerRefusedAt: null, sellerBonusReleased: false, sellerBonusReleasedAt: null,
        handoverSubmittedAt: null, handoverProofPath: null, handoverProofUrl: null,
    } };
    return sale;
}

describe('new sale completion capture', () => {
    it('does no account read or insert while disabled', async () => {
        const tx = transaction();
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        await queueTrustpilotAdminSold(tx, { id: 'listing-1', sellerId: customer.id }, 'closure-1');
        expect(tx.sale.findUnique).not.toHaveBeenCalled();
        expect(tx.user.findUnique).not.toHaveBeenCalled(); expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it('captures both recorded parties on the supplied transaction with a per-sale, per-party key', async () => {
        enable(); const tx = transaction();
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
        expect(tx.$executeRaw.mock.calls.map((call: any[]) => call.slice(1))).toEqual([
            ['sale:sale-1', 'SELLER', 'listing-1', 'sale-1', customer.id, null, []],
            ['sale:sale-1', 'BUYER', 'listing-1', 'sale-1', buyer.id, null, []],
        ]);
    });
    it('uses the explicit guest contact without manufacturing a buyer account or copying email into the outbox', async () => {
        enable(); const tx = transaction(completedSale({ buyerId: null, buyerEmail: ' Guest@customer-mail.co.uk ', buyerName: 'Guest Buyer' }));
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        const values = tx.$executeRaw.mock.calls[1].slice(1);
        expect(values).toEqual(['sale:sale-1', 'BUYER', 'listing-1', 'sale-1', null, trustpilotEmailHash('guest@customer-mail.co.uk'), []]);
        expect(values.join(' ')).not.toContain('Guest');
        expect(tx.user.findUnique).toHaveBeenCalledTimes(1);
    });
    it('uses email-matching accounts only to honor their opt-out, not as buyer identity', async () => {
        enable(); const tx = transaction(completedSale({ buyerId: null, buyerEmail: buyer.email }));
        tx.user.findMany.mockResolvedValue([{ ...buyer, preferences: { notifications: { email: false } } }]);
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
        tx.$executeRaw.mockClear(); tx.user.findMany.mockResolvedValue([buyer]);
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        expect(tx.$executeRaw.mock.calls[1].slice(1)).toContain(null);
        expect(tx.$executeRaw.mock.calls[1][5]).toBeNull();
        expect(tx.$executeRaw.mock.calls[1][7]).toEqual([buyer.id]);
    });
    it.each([null, 'info@carmazium.com', 'qa@example.com', 'invalid email'])('does not invent a buyer for unavailable or excluded contact %s', async buyerEmail => {
        enable(); const tx = transaction(completedSale({ buyerId: null, buyerEmail }));
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
        expect(tx.$executeRaw.mock.calls[0][2]).toBe('SELLER');
    });
    it('does not send two invitations to one email address', async () => {
        enable(); const tx = transaction(completedSale({ buyerId: null, buyerEmail: customer.email }));
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    });
    it('does not capture an auction win before collection or handover approval', async () => {
        enable(); const tx = transaction(auctionSale());
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it.each(['collection', 'approval'])('captures both parties after %s without requiring a bonus payout', async mode => {
        enable(); const sale = auctionSale(); const tx = transaction(sale);
        if (mode === 'collection') tx.analyticsEvent.findFirst.mockResolvedValue({ id: 'collected-1' });
        else Object.assign(sale.listing.auction, { sellerBonusReleased: true, sellerBonusReleasedAt: new Date(),
            handoverSubmittedAt: new Date(), handoverProofPath: 'private-proof' });
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    });
    it.each([{ buyerRefusedAt: new Date() }, { buyerFeePaid: false }, { winnerId: 'another-buyer' }, { deletedAt: new Date() }])('rejects ineligible auction completion %p', async patch => {
        enable(); const sale = auctionSale(); Object.assign(sale.listing.auction, patch);
        const tx = transaction(sale); tx.analyticsEvent.findFirst.mockResolvedValue({ id: 'collected-1' });
        await queueTrustpilotSaleCompletion(tx, 'sale-1');
        expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it('rejects cancelled, missing, unsold, reassigned and self-dealing sale records', async () => {
        enable();
        for (const sale of [null, completedSale({ buyerId: customer.id }), completedSale({ sellerId: 'another-seller' }),
            completedSale({ listing: { ...completedSale().listing, status: 'ACTIVE' } })]) {
            const tx = transaction(sale); await queueTrustpilotSaleCompletion(tx, 'sale-1');
            expect(tx.$executeRaw).not.toHaveBeenCalled();
        }
        const tx = transaction(); tx.saleCancellationRequest.findFirst.mockResolvedValue({ id: 'cancel-1' });
        await queueTrustpilotSaleCompletion(tx, 'sale-1'); expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it('records an external closure for the actual seller only, with listing in the key', async () => {
        enable(); const tx = transaction();
        await queueTrustpilotAdminSold(tx, { id: 'listing-1', sellerId: customer.id }, 'closure-1');
        expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['admin-sold:closure-1:listing-1', 'listing-1', 'closure-1', customer.id]);
        expect(tx.sale.findUnique).not.toHaveBeenCalled();
    });
});

describe('Trustpilot completion outbox delivery', () => {
    function setup(sale = completedSale(), party: 'SELLER' | 'BUYER' = 'SELLER') {
        enable();
        const row = { completionKey: 'sale:sale-1', party, listingId: 'listing-1', saleId: 'sale-1',
            closureEventId: null, userId: party === 'SELLER' ? customer.id : sale.buyerId,
            recipientEmailHash: party === 'BUYER' && !sale.buyerId ? trustpilotEmailHash(sale.buyerEmail) : null,
            preferenceUserIds: [] as string[] };
        const db = transaction(sale);
        db.$queryRaw = jest.fn().mockResolvedValueOnce([row]).mockResolvedValue([]);
        const email = { sendEmail: jest.fn().mockResolvedValue({ id: 'synthetic-accepted-id' }) };
        const delivery = { allowed: jest.fn().mockResolvedValue(true) };
        const service = new TrustpilotInvitationsService(db, email as any, delivery as any);
        (service as any).logger = { error: jest.fn() };
        return { db, row, email, delivery, service };
    }
    it('checks suppression and submits the neutral private trigger only after claiming', async () => {
        const { db, email, delivery, service } = setup(); await service.process();
        expect(delivery.allowed).toHaveBeenCalledWith(customer.email);
        expect(email.sendEmail).toHaveBeenCalledWith({ to: process.env.TRUSTPILOT_AFS_EMAIL, subject: 'CarMazium experience',
            html: trustpilotAfsHtml(customer, 'carmazium-sale-sale-1-seller'), sensitiveRecipients: true });
        expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(email.sendEmail.mock.invocationCallOrder[0]);
        expect(db.$executeRaw.mock.calls[0].slice(1)).toEqual(['SUBMITTED', 'provider-accepted', 'synthetic-accepted-id', 'sale:sale-1', 'SELLER']);
        expect(db.$queryRaw.mock.calls[0][0].join(' ')).not.toContain('trustpilot_listing_invitations');
    });
    it.each([{ preferences: { notifications: { email: false } } }, { role: 'ADMIN' },
        { deletedAt: new Date() }, { email: 'info@carmazium.com' }, { isEmailVerified: false }])('rechecks eligibility after completion %p', async patch => {
        const { db, email, service } = setup();
        db.user.findUnique.mockResolvedValue({ ...customer, ...patch });
        await service.process(); expect(email.sendEmail).not.toHaveBeenCalled();
        expect(db.$executeRaw.mock.calls[0][1]).toBe('SKIPPED');
    });
    it('rechecks current cancellation and skips a deleted Sale instead of inferring a replacement', async () => {
        for (const mode of ['deleted', 'cancelled']) {
            const { db, email, service } = setup();
            if (mode === 'deleted') db.sale.findUnique.mockResolvedValue(null);
            else db.saleCancellationRequest.findFirst.mockResolvedValue({ id: 'cancel-1' });
            await service.process(); expect(email.sendEmail).not.toHaveBeenCalled();
        }
    });
    it('does not redirect captured invitations to a different buyer or changed guest contact', async () => {
        const known = setup(completedSale(), 'BUYER');
        known.db.sale.findUnique.mockResolvedValue(completedSale({ buyerId: 'new-buyer' }));
        known.db.user.findUnique.mockImplementation(async ({ where }: any) => where.id === customer.id ? customer : { ...buyer, id: 'new-buyer' });
        await known.service.process(); expect(known.email.sendEmail).not.toHaveBeenCalled();
        const guest = setup(completedSale({ buyerId: null, buyerEmail: 'guest@customer-mail.co.uk' }), 'BUYER');
        guest.db.sale.findUnique.mockResolvedValue(completedSale({ buyerId: null, buyerEmail: 'changed@customer-mail.co.uk' }));
        await guest.service.process(); expect(guest.email.sendEmail).not.toHaveBeenCalled();
    });
    it.each(['deleted', 'anonymized', 'email-changed', 'opted-out'])('retains a guest account preference binding after the account is %s', async mode => {
        const { db, row, email, service } = setup(completedSale({ buyerId: null, buyerEmail: buyer.email }), 'BUYER');
        row.preferenceUserIds = [buyer.id];
        const captured = mode === 'deleted' ? [] : [{ ...buyer,
            ...(mode === 'anonymized' ? { deletedAt: new Date(), email: 'deleted@account.invalid' } : {}),
            ...(mode === 'email-changed' ? { email: 'new-address@customer-mail.co.uk' } : {}),
            ...(mode === 'opted-out' ? { preferences: { notifications: { email: false } } } : {}),
        }];
        // The address-only lookup no longer finds the original account; its captured ID still protects it.
        db.user.findMany.mockImplementation(async ({ where }: any) => where.id ? captured : []);
        await service.process(); expect(email.sendEmail).not.toHaveBeenCalled();
        expect(db.$executeRaw.mock.calls[0].slice(1, 3)).toEqual(['SKIPPED', 'completion-or-recipient-ineligible']);
    });
    it('allows a guest whose captured preference account still exists and remains eligible', async () => {
        const { db, row, email, service } = setup(completedSale({ buyerId: null, buyerEmail: buyer.email }), 'BUYER');
        row.preferenceUserIds = [buyer.id]; db.user.findMany.mockResolvedValue([buyer]);
        await service.process(); expect(email.sendEmail).toHaveBeenCalledTimes(1);
        expect(row.userId).toBeNull();
    });
    it('honors guest email suppression before sharing it with Trustpilot', async () => {
        const { db, email, delivery, service } = setup(completedSale({ buyerId: null, buyerEmail: 'guest@customer-mail.co.uk' }), 'BUYER');
        delivery.allowed.mockResolvedValue(false); await service.process();
        expect(delivery.allowed).toHaveBeenCalledWith('guest@customer-mail.co.uk');
        expect(email.sendEmail).not.toHaveBeenCalled();
        expect(db.$executeRaw.mock.calls[0].slice(1, 3)).toEqual(['SKIPPED', 'recipient-suppressed']);
    });
    it.each([null, undefined, { id: '' }])('keeps missing acceptance unconfirmed without replay', async result => {
        const { db, email, service } = setup(); email.sendEmail.mockResolvedValue(result);
        await service.process(); await service.process();
        expect(email.sendEmail).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.calls[0].slice(1, 3)).toEqual(['UNCONFIRMED', 'provider-not-confirmed']);
    });
    it('does not resend after an accepted receipt cannot be persisted', async () => {
        const { db, email, service } = setup(); db.$executeRaw.mockRejectedValueOnce(new Error('db unavailable'));
        await service.process(); await service.process(); expect(email.sendEmail).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.calls[1].slice(1, 3)).toEqual(['UNCONFIRMED', 'submission-unconfirmed']);
    });
    it('holds an ambiguous SMTP error without replay or leaked details', async () => {
        const { db, email, service } = setup(); email.sendEmail.mockRejectedValue(new Error('private route timeout after DATA'));
        await service.process(); await service.process(); expect(email.sendEmail).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.calls[0].slice(1, 3)).toEqual(['UNCONFIRMED', 'submission-unconfirmed']);
        expect(JSON.stringify((service as any).logger.error.mock.calls)).not.toContain('private route');
    });
    it('does not scan or claim rows while disabled', async () => {
        const { db, email, service } = setup(); delete process.env.TRUSTPILOT_AFS_ENABLED;
        await service.process(); expect(db.$queryRaw).not.toHaveBeenCalled(); expect(email.sendEmail).not.toHaveBeenCalled();
    });
});


describe('administrative external-closure delivery', () => {
    function setup() {
        enable(); const row = { completionKey: 'admin-sold:closure-1:listing-1', party: 'SELLER', listingId: 'listing-1',
            saleId: null, closureEventId: 'closure-1', userId: customer.id, recipientEmailHash: null, preferenceUserIds: [] };
        const db = transaction(null);
        db.$queryRaw = jest.fn().mockResolvedValueOnce([row]).mockResolvedValue([]);
        db.listing = { findUnique: jest.fn().mockResolvedValue({ sellerId: customer.id, status: 'SOLD', deletedAt: null, auction: null }) };
        db.analyticsEvent.findFirst.mockResolvedValue({ id: 'closure-1', createdAt: new Date() });
        const email = { sendEmail: jest.fn().mockResolvedValue({ id: 'synthetic-admin-accepted' }) };
        const service = new TrustpilotInvitationsService(db, email as any, { allowed: jest.fn().mockResolvedValue(true) } as any);
        return { row, db, email, service };
    }
    it('submits the seller-only audit-and-listing reference without inferring a buyer', async () => {
        const { db, email, service } = setup(); await service.process();
        expect(email.sendEmail).toHaveBeenCalledTimes(1);
        expect(email.sendEmail.mock.calls[0][0].html).toBe(trustpilotAfsHtml(customer, 'carmazium-external-sale-closure-1-listing-1-seller'));
        expect(db.user.findUnique).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.calls[0].slice(1)).toEqual(['SUBMITTED', 'provider-accepted', 'synthetic-admin-accepted', 'admin-sold:closure-1:listing-1', 'SELLER']);
    });
    it.each(['missing-audit', 'newer-closure', 'changed-owner', 'reopened-listing', 'new-sale', 'auction-winner', 'cancellation'])('skips stale external closure: %s', async mode => {
        const { db, email, service } = setup();
        if (mode === 'missing-audit') db.analyticsEvent.findFirst.mockResolvedValue(null);
        if (mode === 'newer-closure') db.analyticsEvent.findFirst.mockResolvedValue({ id: 'closure-2', createdAt: new Date() });
        if (mode === 'changed-owner') db.listing.findUnique.mockResolvedValue({ sellerId: 'other', status: 'SOLD' });
        if (mode === 'reopened-listing') db.listing.findUnique.mockResolvedValue({ sellerId: customer.id, status: 'ACTIVE' });
        if (mode === 'new-sale') db.sale.findUnique.mockResolvedValue({ id: 'new-sale' });
        if (mode === 'auction-winner') db.listing.findUnique.mockResolvedValue({ sellerId: customer.id, status: 'SOLD', auction: { winnerId: buyer.id } });
        if (mode === 'cancellation') db.saleCancellationRequest.findFirst.mockResolvedValue({ id: 'cancel-1' });
        await service.process(); expect(email.sendEmail).not.toHaveBeenCalled();
        expect(db.$executeRaw.mock.calls[0].slice(1, 3)).toEqual(['SKIPPED', 'completion-or-recipient-ineligible']);
    });
});
