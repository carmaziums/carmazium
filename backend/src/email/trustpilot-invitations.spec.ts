import { queueTrustpilotListingPublication, trustpilotAfsConfig, trustpilotAfsHtml, trustpilotRecipientExclusion, TrustpilotRecipient } from './trustpilot-invitations';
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
        const html = trustpilotAfsHtml({ ...customer, firstName }, 'listing-1');
        const json = html.match(/<script type="application\/json\+trustpilot">(.*?)<\/script>/)?.[1];
        expect(JSON.parse(json!)).toEqual({ recipientEmail: customer.email, recipientName: firstName, referenceId: 'carmazium-listing-listing-1' });
        expect(html.match(/<\/script>/g)).toHaveLength(1);
        expect(html).not.toContain('<img');
        expect(html).not.toMatch(/vehicle|price|payment|attachment|bcc/i);
    });
});

describe('future publication capture', () => {
    const transaction = () => ({ user: { findUnique: jest.fn().mockResolvedValue(customer) }, $executeRaw: jest.fn().mockResolvedValue(1) });
    it('does no account read or insert while disabled, so activation cannot backfill disabled periods', async () => {
        const tx = transaction();
        await queueTrustpilotListingPublication(tx as any, { id: 'listing-1', sellerId: customer.id });
        expect(tx.user.findUnique).not.toHaveBeenCalled(); expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
    it('captures the event on the provided publication transaction without copying customer PII', async () => {
        enable(); const tx = transaction();
        await queueTrustpilotListingPublication(tx as any, { id: 'listing-1', sellerId: customer.id });
        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
        expect(tx.$executeRaw.mock.calls[0].slice(1)).toEqual(['listing-1', customer.id]);
    });
    it('does not enqueue internal or opted-out customers', async () => {
        enable(); const tx = transaction(); tx.user.findUnique.mockResolvedValue({ ...customer, role: 'ADMIN' });
        await queueTrustpilotListingPublication(tx as any, { id: 'listing-1', sellerId: customer.id });
        expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
});

describe('Trustpilot outbox delivery', () => {
    function setup() {
        enable();
        const row = { listingId: 'listing-1', userId: customer.id };
        const db: any = {
            $queryRaw: jest.fn().mockResolvedValueOnce([row]).mockResolvedValue([]),
            $executeRaw: jest.fn().mockResolvedValue(1),
            listing: { findUnique: jest.fn().mockResolvedValue({ sellerId: customer.id, deletedAt: null }) },
            user: { findUnique: jest.fn().mockResolvedValue(customer) },
        };
        const email = { sendEmail: jest.fn().mockResolvedValue({ id: 'synthetic-accepted-id' }) };
        const delivery = { allowed: jest.fn().mockResolvedValue(true) };
        const service = new TrustpilotInvitationsService(db, email as any, delivery as any);
        (service as any).logger = { error: jest.fn() };
        return { db, email, delivery, service };
    }
    it('checks customer suppression and submits only the minimal private trigger after claiming', async () => {
        const { db, email, delivery, service } = setup(); await service.process();
        expect(delivery.allowed).toHaveBeenCalledWith(customer.email);
        expect(email.sendEmail).toHaveBeenCalledWith({ to: process.env.TRUSTPILOT_AFS_EMAIL, subject: 'CarMazium listing experience', html: trustpilotAfsHtml(customer, 'listing-1'), sensitiveRecipients: true });
        expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(email.sendEmail.mock.invocationCallOrder[0]);
        expect(db.$executeRaw.mock.calls[0].slice(1)).toEqual(['SUBMITTED', 'provider-accepted', 'synthetic-accepted-id', 'listing-1']);
    });
    it('rechecks email preferences after publication', async () => {
        const { db, email, service } = setup();
        db.user.findUnique.mockResolvedValue({ ...customer, preferences: { notifications: { email: false } } });
        await service.process(); expect(email.sendEmail).not.toHaveBeenCalled();
        expect(db.$executeRaw.mock.calls[0].slice(1, 3)).toEqual(['SKIPPED', 'email-preferences']);
    });
    it.each([{ role: 'ADMIN' }, { deletedAt: new Date() }, { email: 'info@carmazium.com' }, { isEmailVerified: false }])('blocks a customer who became ineligible after publication', async patch => {
        const { db, email, service } = setup(); db.user.findUnique.mockResolvedValue({ ...customer, ...patch });
        await service.process(); expect(email.sendEmail).not.toHaveBeenCalled();
        expect(db.$executeRaw.mock.calls[0][1]).toBe('SKIPPED');
    });
    it('does not send customer details when the customer is suppressed', async () => {
        const { db, email, delivery, service } = setup(); delivery.allowed.mockResolvedValue(false);
        await service.process(); expect(email.sendEmail).not.toHaveBeenCalled();
        expect(db.$executeRaw.mock.calls[0].slice(1, 3)).toEqual(['SKIPPED', 'recipient-suppressed']);
    });
    it.each([null, undefined, { id: '' }])('keeps missing provider acceptance unconfirmed without replay', async result => {
        const { db, email, service } = setup(); email.sendEmail.mockResolvedValue(result);
        await service.process(); await service.process();
        expect(email.sendEmail).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.calls[0].slice(1, 3)).toEqual(['UNCONFIRMED', 'provider-not-confirmed']);
    });
    it('does not resend after an accepted message receipt cannot be written', async () => {
        const { db, email, service } = setup(); db.$executeRaw.mockRejectedValueOnce(new Error('db unavailable'));
        await service.process(); await service.process(); expect(email.sendEmail).toHaveBeenCalledTimes(1);
        expect(db.$executeRaw.mock.calls[1].slice(1, 3)).toEqual(['UNCONFIRMED', 'submission-unconfirmed']);
    });
    it('holds an ambiguous transport error and does not leak its details', async () => {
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
