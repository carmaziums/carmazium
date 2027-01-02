import { randomBytes } from 'node:crypto';
import { AppleGrants } from './apple-grants';

describe('Apple grant lifecycle (synthetic provider only)', () => {
    const original = process.env;
    const raw = 'fixture-opaque-token';
    const user = 'fixture';
    const identity = { iss: 'https://appleid.apple.com', aud: 'fixture-client', sub: 'apple-user', exp: 4102444800 };
    function response(claims: object) {
        return new Response(JSON.stringify({ id_token: 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature' }));
    }
    function setup() {
        const db = { $executeRaw: jest.fn().mockResolvedValue(1), $queryRaw: jest.fn().mockResolvedValue([]) };
        const grants = new AppleGrants(db as any);
        const send = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('unexpected request'));
        return { db, send, grants };
    }
    beforeEach(() => {
        process.env = { ...original, APPLE_OAUTH_CLIENT_ID: 'fixture-client', APPLE_OAUTH_CLIENT_SECRET: 'fixture-secret',
            APPLE_GRANT_KEY_B64: randomBytes(32).toString('base64') };
    });
    afterEach(() => { process.env = original; jest.restoreAllMocks(); });
    it('does not contact Apple or query private storage without configuration', async () => {
        const { db, grants, send } = setup();
        delete process.env.APPLE_GRANT_KEY_B64;
        await expect(grants.remember(user, raw)).rejects.toThrow();
        await grants.recover();
        expect(send).not.toHaveBeenCalled();
        expect(db.$queryRaw).not.toHaveBeenCalled();
    });
    it.each([{ aud: 'different' }, { exp: 1 }, { iss: 'https://example.invalid' }, { sub: '' }])('rejects unexpected Apple identity %j', async patch => {
        const { db, grants, send } = setup();
        send.mockResolvedValueOnce(response({ ...identity, ...patch }));
        await expect(grants.remember(user, raw)).rejects.toThrow();
        expect(db.$executeRaw).not.toHaveBeenCalled();
    });
    it('requires a linked, active account and rejects a zero-row write', async () => {
        const { db, grants, send } = setup();
        send.mockResolvedValueOnce(response(identity));
        db.$executeRaw.mockResolvedValueOnce(0);
        await expect(grants.remember(user, raw)).rejects.toThrow();
        const sql = db.$executeRaw.mock.calls[0][0].join('?');
        expect(sql).toContain('auth.identities');
        expect(sql).toContain('account_deletion_requests');
    });
    it('keeps encrypted material for retry, binds it to one user, deletes only after Apple success', async () => {
        const { db, grants, send } = setup();
        send.mockResolvedValueOnce(response(identity));
        await grants.remember(user, raw);
        const sealed = db.$executeRaw.mock.calls[0][1];
        expect(JSON.stringify(db.$executeRaw.mock.calls)).not.toContain(raw);
        const grant = { user_id: user, sealed };
        db.$queryRaw.mockResolvedValueOnce([{ ...grant, user_id: 'someone-else' }]).mockResolvedValue([grant]);
        await grants.recover();
        expect(send).toHaveBeenCalledTimes(1);
        send.mockResolvedValueOnce(new Response(null, { status: 503 }));
        await grants.recover();
        expect(db.$executeRaw).toHaveBeenCalledTimes(1);
        send.mockResolvedValueOnce(new Response(null, { status: 200 }));
        await grants.recover();
        expect(send.mock.calls[2][0]).toBe('https://appleid.apple.com/auth/revoke');
        expect((send.mock.calls[2][1]?.body as URLSearchParams).get('token')).toBe(raw);
        expect(db.$executeRaw.mock.calls[1][2]).toBe(db.$queryRaw.mock.calls[2][1]);
    });
});
