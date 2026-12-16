import { AuthService } from '../auth/auth.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('trusted email verification during first account sync', () => {
    const email = 'example@privaterelay.appleid.com';
    function setup(confirmed: boolean, existing: any = null) {
        const prisma: any = {
            user: {
                findUnique: jest.fn().mockResolvedValue(existing),
                create: jest.fn(async ({ data }) => ({ ...data, role: 'BUYER' })),
                update: jest.fn(async ({ data }) => ({ ...existing, ...data })),
            },
            notification: { create: jest.fn().mockResolvedValue({}) },
        };
        const mail: any = { sendWelcomeEmail: jest.fn().mockResolvedValue({}) };
        const auth = new AuthService(prisma, mail);
        const getUser = jest.fn().mockResolvedValue({ data: { user: {
            id: 'apple-user', email,
            email_confirmed_at: confirmed ? '2026-11-29T12:00:00Z' : null,
            // Deliberately hostile metadata must not affect the result.
            user_metadata: { email_verified: true, provider: 'apple' },
        } }, error: null });
        (auth as any).supabase = { auth: { getUser } };
        const users = new UsersService(prisma, mail, { get: () => undefined } as any);
        return { auth, getUser, prisma, controller: new UsersController(users, auth) };
    }

    it('creates a verified private-relay account on the first sync', async () => {
        const { controller, getUser } = setup(true);
        const result = await controller.sync({ email, isEmailVerified: false }, 'Bearer valid');
        expect(getUser).toHaveBeenCalledWith('valid');
        expect(result.data.isEmailVerified).toBe(true);
        expect(result.isNewUser).toBe(true);
    });

    it('does not trust a relay domain, body flag, or client-editable metadata as proof', async () => {
        const { controller } = setup(false);
        const result = await controller.sync({ email, isEmailVerified: true }, 'Bearer valid');
        expect(result.data.isEmailVerified).toBe(false);
    });

    it('repairs a stale unverified profile using confirmed server identity', async () => {
        const { controller } = setup(true, { id: 'apple-user', email, isEmailVerified: false });
        const result = await controller.sync({ email }, 'Bearer valid');
        expect(result.data.isEmailVerified).toBe(true);
        expect(result.isNewUser).toBe(false);
    });

    it('does not downgrade a previously verified profile', async () => {
        const { controller } = setup(false, { id: 'apple-user', email, isEmailVerified: true });
        expect((await controller.sync({ email }, 'Bearer valid')).data.isEmailVerified).toBe(true);
    });

    it('rejects a forged or expired access token before writing a profile', async () => {
        const { controller, getUser, prisma } = setup(true);
        getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthApiError', status: 401, message: 'Invalid JWT' } });
        await expect(controller.sync({ email, isEmailVerified: true }, 'Bearer forged')).rejects.toThrow('valid Supabase session');
        expect(prisma.user.create).not.toHaveBeenCalled();
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('rejects attempts to verify another email address', async () => {
        const { controller, prisma } = setup(true);
        await expect(controller.sync({ email: 'other@example.com' }, 'Bearer valid')).rejects.toThrow('does not match');
        expect(prisma.user.create).not.toHaveBeenCalled();
    });
});
