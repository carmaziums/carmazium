import { UnverifiedAccountCleanupService } from './unverified-account-cleanup.service';

describe('Unverified signup cleanup orchestration', () => {
    function setup(claimed = true) {
        const prisma: any = { $queryRaw: jest.fn().mockImplementation(async (sql: TemplateStringsArray) => {
            const query = sql.join('');
            if (query.includes('expired_signups')) return [{ id: 'candidate' }];
            if (query.includes('protected_admin_accounts')) return [{ protected: false }];
            if (query.includes('claim_signup')) return [{ claimed }];
            throw new Error('Unexpected cleanup query');
        }), $executeRaw: jest.fn() };
        const config: any = { get: (key: string) => ({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'server-only' }[key]) };
        const service = new UnverifiedAccountCleanupService(prisma, config);
        const admin = { getUserById: jest.fn().mockResolvedValue({ data: { user: { id: 'candidate', email_confirmed_at: null } } }), deleteUser: jest.fn().mockResolvedValue({ error: null }) };
        (service as any).supabaseAdmin = { auth: { admin } };
        return { service, prisma, admin };
    }
    it('deletes only after an authoritative recheck and an exclusive database claim', async () => {
        const { service, prisma, admin } = setup();
        expect(await service.cleanup()).toEqual({ scanned: 1, deleted: 1, skipped: 0, failed: 0, dryRun: false });
        expect(admin.deleteUser).toHaveBeenCalledWith('candidate', false);
        expect(prisma.$queryRaw).toHaveBeenCalledTimes(3);
        expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });
    it('dry run never claims or deletes', async () => {
        const { service, prisma, admin } = setup();
        expect((await service.cleanup(true)).scanned).toBe(1);
        expect(admin.getUserById).not.toHaveBeenCalled();
        expect(admin.deleteUser).not.toHaveBeenCalled();
        expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });
    it.each([{ email_confirmed_at: '2026-11-29' }, { last_sign_in_at: '2026-11-29' }])('protects changed verification/activity: %p', async update => {
        const { service, admin, prisma } = setup();
        admin.getUserById.mockResolvedValue({ data: { user: { id: 'candidate', ...update } } } as any);
        expect((await service.cleanup()).skipped).toBe(1);
        expect(admin.deleteUser).not.toHaveBeenCalled();
        expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    });
    it('does not delete after a lost claim or a policy change', async () => {
        const { service, admin } = setup(false);
        expect((await service.cleanup()).skipped).toBe(1);
        expect(admin.deleteUser).not.toHaveBeenCalled();
    });
    it('reports a guarded refusal and releases its own claim without retrying', async () => {
        const { service, admin, prisma } = setup();
        admin.deleteUser.mockResolvedValue({ error: { message: 'no longer eligible' } } as any);
        expect((await service.cleanup()).failed).toBe(1);
        expect(admin.deleteUser).toHaveBeenCalledTimes(1);
        expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });
    it('missing credentials or migration cannot delete anything', async () => {
        const { service, admin, prisma } = setup();
        prisma.$queryRaw.mockReset().mockRejectedValue(new Error('missing schema'));
        await expect(service.cleanup()).rejects.toThrow('missing schema');
        expect(admin.deleteUser).not.toHaveBeenCalled();
        const disabled = new UnverifiedAccountCleanupService(prisma, { get: () => undefined } as any);
        expect((await disabled.cleanup()).scanned).toBe(0);
    });
});
