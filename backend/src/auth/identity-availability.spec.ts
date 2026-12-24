import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { SessionAuthGuard } from './guards/session-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { UsersController } from '../users/users.controller';

const identity = {
    id: '11111111-1111-4111-8111-111111111111', email: 'Member@Example.test',
    email_confirmed_at: '2026-12-05T00:00:00Z', user_metadata: {},
};
const local = { id: identity.id, email: identity.email.toLowerCase(), role: 'BUYER',
    isEmailVerified: true, deletedAt: null, passwordHash: 'must-never-return' };
const context = (request: any): any => ({
    getHandler: () => function handler() {}, getClass: () => class Controller {},
    switchToHttp: () => ({ getRequest: () => request }),
});

function fixture(result: any = { data: { user: identity }, error: null }, thrown = false) {
    // Build the real service methods with inert dependencies; no SDK client,
    // network listener, database or authentication session is created.
    const service = Object.create(AuthService.prototype) as AuthService;
    const getUser = thrown ? jest.fn().mockRejectedValue(result) : jest.fn().mockResolvedValue(result);
    const db = { user: { findUnique: jest.fn().mockResolvedValue(local), create: jest.fn(), update: jest.fn() } };
    const logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    Object.assign(service, { supabase: { auth: { getUser } }, prisma: db, logger,
        verifyTokenLocally: jest.fn().mockResolvedValue(null) });
    return { service, getUser, db, logger };
}

async function expectUnavailable(promise: Promise<unknown>) {
    const error = await promise.then(() => null, failure => failure);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.getStatus()).toBe(503);
    expect(error.message).toBe('Identity verification is temporarily unavailable. Please retry.');
    expect(JSON.stringify(error.getResponse())).not.toContain('sensitive-upstream-detail');
}

describe('Supabase identity availability is distinct from rejection', () => {
    const unavailable = [
        ['SDK network retry', { name: 'AuthRetryableFetchError', status: 0 }],
        ['DNS exception', Object.assign(new TypeError('sensitive-upstream-detail'), { cause: { code: 'ENOENT' } })],
        ['timeout', { name: 'AbortError', message: 'sensitive-upstream-detail' }],
        ['HTTP408', { status: 408 }], ['HTTP425', { status: 425 }],
        ['HTTP429', { status: 429 }], ['HTTP500', { status: 500 }],
        ['HTTP502', { status: 502 }], ['HTTP503', { status: 503 }],
        ['unknown SDK failure', { name: 'AuthUnknownError', message: 'sensitive-upstream-detail' }],
        ['retryable SDK error overrides status', { name: 'AuthRetryableFetchError', status: 400 }],
    ] as const;

    for (const method of ['getSupabaseIdentity', 'verifySupabaseToken'] as const) {
        it.each(unavailable)(method + ' returns controlled503 for returned %s', async (_name, upstream) => {
            const f = fixture({ data: { user: null }, error: upstream });
            await expectUnavailable(f.service[method]('synthetic-token'));
            expect(f.db.user.findUnique).not.toHaveBeenCalled();
            expect(f.db.user.create).not.toHaveBeenCalled();
            expect(f.db.user.update).not.toHaveBeenCalled();
            expect(f.logger.error).not.toHaveBeenCalled();
            expect(f.logger.warn).not.toHaveBeenCalled();
        });

        it.each(unavailable)(method + ' returns controlled503 for thrown %s', async (_name, upstream) => {
            const f = fixture(upstream, true);
            await expectUnavailable(f.service[method]('synthetic-token'));
            expect(f.db.user.findUnique).not.toHaveBeenCalled();
            expect(f.logger.error).not.toHaveBeenCalled();
        });

        it.each([400, 401, 403, 404, 422])(method + ' keeps definitive HTTP%s rejection invalid', async status => {
            const f = fixture({ data: { user: null }, error: { name: 'AuthApiError', status } });
            await expect(f.service[method]('rejected-token')).resolves.toBeNull();
            expect(f.db.user.findUnique).not.toHaveBeenCalled();
        });

        it.each(['AuthSessionMissingError', 'AuthInvalidJwtError'])(method + ' keeps %s invalid', async name => {
            const f = fixture({ name }, true);
            await expect(f.service[method]('rejected-token')).resolves.toBeNull();
        });

        it(method + ' does not contact Supabase for an empty token', async () => {
            const f = fixture();
            await expect(f.service[method]('  ')).resolves.toBeNull();
            expect(f.getUser).not.toHaveBeenCalled();
        });
    }

    it('requires actual remote identity and confirmation timestamp for identity reads', async () => {
        const f = fixture();
        await expect(f.service.getSupabaseIdentity('valid-token')).resolves.toEqual({
            id: identity.id, email: local.email, isEmailVerified: true,
        });
        f.getUser.mockResolvedValueOnce({ data: { user: { ...identity, email_confirmed_at: null,
            user_metadata: { email_verified: true } } }, error: null });
        await expect(f.service.getSupabaseIdentity('valid-token')).resolves.toMatchObject({ isEmailVerified: false });
    });

    it('preserves valid remote-token resolution and strips local password fields', async () => {
        const f = fixture();
        const user = await f.service.verifySupabaseToken('valid-token');
        expect(user).toMatchObject({ id: identity.id, email: local.email });
        expect(user).not.toHaveProperty('passwordHash');
        expect(f.db.user.findUnique).toHaveBeenCalledTimes(1);
        expect(f.db.user.create).not.toHaveBeenCalled();
    });

    it('preserves existing valid locally verified fast path without an upstream read', async () => {
        const f = fixture();
        (f.service as any).verifyTokenLocally.mockResolvedValue({ id: identity.id });
        await expect(f.service.verifySupabaseToken('locally-verified-token')).resolves.toEqual({ id: identity.id });
        expect(f.getUser).not.toHaveBeenCalled();
    });
});

describe('auth callers propagate availability failures without granting or clearing sessions', () => {
    it('the bearer guard preserves503 and never attaches a user or writes a cookie', async () => {
        const f = fixture({ data: { user: null }, error: { status: 503 } });
        const request: any = { headers: { authorization: 'Bearer synthetic-token' }, session: { cookie: {} } };
        await expectUnavailable(new SessionAuthGuard(f.service).canActivate(context(request)));
        expect(request.user).toBeUndefined();
        expect(request.session).toEqual({ cookie: {} });
    });

    it('the bearer guard still returns401 for an invalid token', async () => {
        const f = fixture({ data: { user: null }, error: { status: 401 } });
        const request = { headers: { authorization: 'Bearer invalid-token' }, session: { cookie: {} } };
        await expect(new SessionAuthGuard(f.service).canActivate(context(request))).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('the normal login bridge preserves503 and does not rotate or replace a session', async () => {
        const f = fixture({ data: { user: null }, error: { status: 429 } });
        const session = { userId: 'existing-user', regenerate: jest.fn(), destroy: jest.fn() };
        await expectUnavailable(new AuthController(f.service).createSupabaseSession('synthetic-token', { session } as any));
        expect(session.userId).toBe('existing-user');
        expect(session.regenerate).not.toHaveBeenCalled();
        expect(session.destroy).not.toHaveBeenCalled();
    });

    it('admin step-up fails closed with503 without treating the verified session as invalid', async () => {
        const f = fixture({ data: { user: null }, error: { status: 503 } });
        const admin = { ...local, role: 'ADMIN', lockoutUntil: null };
        const db = { user: { findUnique: jest.fn().mockResolvedValue(admin) } };
        const guard = new RolesGuard({ getAllAndOverride: () => ['ADMIN'] } as any, db as any, f.service);
        const request = { method: 'POST', headers: { authorization: 'Bearer synthetic-token' },
            user: admin, session: { userId: admin.id, userRole: 'ADMIN' } };
        await expectUnavailable(guard.canActivate(context(request)));
        expect(request.session.userId).toBe(admin.id);
    });

    it('user sync preserves503 and performs no identity or role write', async () => {
        const f = fixture({ data: { user: null }, error: { status: 503 } });
        const syncUser = jest.fn();
        const controller = Object.create(UsersController.prototype) as UsersController;
        Object.assign(controller, { authService: f.service, usersService: { syncUser } });
        await expectUnavailable(controller.sync({ email: local.email, role: 'DEALER' }, 'Bearer synthetic-token'));
        expect(syncUser).not.toHaveBeenCalled();
    });
});
