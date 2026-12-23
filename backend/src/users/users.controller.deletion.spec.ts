import { BadRequestException } from '@nestjs/common';
import { UsersController } from './users.controller';

describe('completed account deletion response', () => {
    function setup(destroy?: any) {
        const users = { deleteAccount: jest.fn().mockResolvedValue({ success: true }) };
        const controller = new UsersController(users as any, {} as any);
        const req: any = destroy ? { session: { destroy, userId: 'fixture', userRole: 'BUYER', cachedUser: { id: 'fixture' }, cachedAt: Date.now() } } : {};
        const res: any = { clearCookie: jest.fn() };
        return { users, controller, req, res, run: () => controller.deleteMe({ id: 'fixture' }, 'DELETE', req, res) };
    }

    it('returns completed erasure for a bearer-only request', async () => {
        const f = setup();
        await expect(f.run()).resolves.toEqual({ success: true });
        expect(f.res.clearCookie).toHaveBeenCalledWith('sid');
    });

    it.each(['callback error', 'synchronous error'])('preserves success after session destruction %s', async kind => {
        const f = setup(jest.fn((callback: any) => {
            if (kind === 'synchronous error') throw new Error('session store offline');
            callback(new Error('session store offline'));
        }));
        await expect(f.run()).resolves.toEqual({ success: true });
        expect(f.req.session.userId).toBeUndefined();
        expect(f.req.session.cachedUser).toBeUndefined();
        expect(f.req.session.cachedAt).toBeUndefined();
        expect(f.res.clearCookie).toHaveBeenCalledWith('sid');
    });

    it('bounds a stuck session-store callback after successful erasure', async () => {
        jest.useFakeTimers();
        try {
            const f = setup(jest.fn());
            const result = f.run();
            await Promise.resolve();
            await jest.advanceTimersByTimeAsync(2_000);
            await expect(result).resolves.toEqual({ success: true });
            expect(f.res.clearCookie).toHaveBeenCalledWith('sid');
        } finally { jest.useRealTimers(); }
    });

    it('does not change successful erasure into failure if cookie cleanup throws', async () => {
        const f = setup();
        f.res.clearCookie.mockImplementation(() => { throw new Error('response cleanup failed'); });
        await expect(f.run()).resolves.toEqual({ success: true });
    });

    it('does not report or perform final logout when erasure is still pending', async () => {
        const destroy = jest.fn();
        const f = setup(destroy);
        f.users.deleteAccount.mockRejectedValue(new Error('cleanup pending'));
        await expect(f.run()).rejects.toThrow('cleanup pending');
        expect(destroy).not.toHaveBeenCalled();
        expect(f.res.clearCookie).not.toHaveBeenCalled();
    });

    it('still requires typed DELETE before creating a deletion request', async () => {
        const f = setup();
        await expect(f.controller.deleteMe({ id: 'fixture' }, 'yes', f.req, f.res)).rejects.toBeInstanceOf(BadRequestException);
        expect(f.users.deleteAccount).not.toHaveBeenCalled();
    });
});
