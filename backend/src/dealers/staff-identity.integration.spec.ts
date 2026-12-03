import { randomUUID } from 'node:crypto';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DealersService } from './dealers.service';
import { AuthService } from '../auth/auth.service';
import { dealerWorkspaceRequests } from './dealer-workspace-context';
import { resolveDealerActor } from './dealer-access';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('Staff membership preserves personal identity with disposable PostgreSQL', () => {
    let prisma: PrismaService;
    let service: DealersService;
    let auth: AuthService;
    const users: string[] = [];
    const profiles: string[] = [];
    let owner: any;
    let profile: any;
    const email = { sendStaffAddedEmail: jest.fn().mockResolvedValue(undefined), sendStaffInviteEmail: jest.fn().mockResolvedValue(undefined) };
    const work = <T>(userId: string, selected: string, task: () => T): T =>
        dealerWorkspaceRequests.run({ user: { id: userId }, headers: { 'x-carmazium-workspace': selected } }, task);
    async function person(role: UserRole = 'BUYER') {
        const user = await prisma.user.create({ data: { email: 'staff-' + randomUUID() + '@invalid.example', role, passwordHash: 'synthetic-only' } });
        users.push(user.id);
        return user;
    }
    async function invitation(user: any, expiresAt = new Date(Date.now() + 60_000)) {
        return prisma.dealerInvite.create({ data: { email: user.email, dealerProfileId: profile.id, token: randomUUID(), role: 'SALES_AGENT', expiresAt } });
    }
    beforeAll(async () => {
        if (!process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa')) throw new Error('Requires disposable local PostgreSQL');
        prisma = new PrismaService();
        service = new DealersService(prisma, email as any, { create: jest.fn().mockResolvedValue(undefined) } as any, {} as any);
        auth = new AuthService(prisma, email as any);
        jest.spyOn(auth as any, 'sendNewAccountOnboarding').mockImplementation(() => undefined);
        owner = await person('DEALER');
        profile = await prisma.dealerProfile.create({ data: { userId: owner.id, companyName: 'Synthetic employer', vatNumber: randomUUID(), isVerified: true } });
        profiles.push(profile.id);
    });
    afterAll(async () => {
        if (!prisma) return;
        await prisma.dealerInvite.deleteMany({ where: { dealerProfileId: { in: profiles } } });
        await prisma.dealerStaff.deleteMany({ where: { userId: { in: users } } });
        await prisma.dealerProfile.deleteMany({ where: { id: { in: profiles } } });
        await prisma.user.deleteMany({ where: { id: { in: users } } });
        await prisma.$disconnect();
    });
    it.each(['BUYER','SELLER','CONTRACTOR','DEALER','ADMIN'] as UserRole[])('adding, removing and reactivating %s never rewrites their account type', async role => {
        const user = await person(role);
        if (role === 'DEALER') {
            const business = await prisma.dealerProfile.create({ data: { userId: user.id, companyName: 'Independent synthetic', vatNumber: randomUUID(), isVerified: true } });
            profiles.push(business.id);
        }
        const staff = await work(owner.id, 'dealer:' + profile.id, () => service.inviteStaff(owner.id, { email: user.email, role: 'SALES_AGENT' } as any));
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe(role);
        expect(await prisma.dealerProfile.count({ where: { userId: user.id } })).toBe(role === 'DEALER' ? 1 : 0);
        expect(await work(user.id, 'personal', () => resolveDealerActor(prisma, user.id))).toBeNull();
        expect(await work(user.id, 'dealer:' + profile.id, () => resolveDealerActor(prisma, user.id))).toMatchObject({ isOwner: false, ownerUserId: owner.id });
        await work(owner.id, 'dealer:' + profile.id, () => service.removeStaff(owner.id, staff.id));
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe(role);
        await expect(work(user.id, 'dealer:' + profile.id, () => resolveDealerActor(prisma, user.id))).rejects.toThrow('no longer have access');
        await work(owner.id, 'dealer:' + profile.id, () => service.inviteStaff(owner.id, { email: user.email, role: 'FINANCE_MANAGER' } as any));
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe(role);
        expect(await work(user.id, 'dealer:' + profile.id, () => resolveDealerActor(prisma, user.id))).toMatchObject({ role: 'FINANCE_MANAGER' });
    });
    it('acceptance verifies email and expiry, consumes one invite and preserves a BUYER without creating dealer KYC', async () => {
        const user = await person();
        const other = await person();
        const invite = await invitation(user);
        await expect(service.acceptInvite(invite.token, other.id)).rejects.toThrow('different email');
        await service.acceptInvite(invite.token, user.id);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe('BUYER');
        expect(await prisma.dealerProfile.findUnique({ where: { userId: user.id } })).toBeNull();
        expect(await prisma.dealerInvite.findUnique({ where: { token: invite.token } })).toBeNull();
        await expect(service.acceptInvite(invite.token, user.id)).rejects.toThrow('already used');
        const expiredUser = await person();
        const expired = await invitation(expiredUser, new Date(Date.now() - 1000));
        await expect(service.acceptInvite(expired.token, expiredUser.id)).rejects.toThrow('expired');
        expect(await prisma.dealerStaff.count({ where: { userId: expiredUser.id } })).toBe(0);
    });
    it.each([true, false])('signup preserves invitation links for explicit acceptance (expired=%s)', async expired => {
        const email = 'new-staff-' + randomUUID() + '@invalid.example';
        const invite = await invitation({ email }, new Date(Date.now() + (expired ? -1000 : 60_000)));
        const user = await auth.register({ email, password: 'synthetic-local-only', role: 'BUYER' });
        users.push(user.id);
        expect(await prisma.dealerStaff.count({ where: { userId: user.id } })).toBe(0);
        expect(await prisma.dealerInvite.findUnique({ where: { token: invite.token } })).not.toBeNull();
        if (expired) await expect(service.acceptInvite(invite.token, user.id)).rejects.toThrow('expired');
        else {
            await service.acceptInvite(invite.token, user.id);
            expect(await prisma.dealerStaff.count({ where: { userId: user.id, isActive: true } })).toBe(1);
        }
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe('BUYER');
    });
    it('acceptance preserves an active staff role and reactivates only through a fresh valid invite', async () => {
        const user = await person('CONTRACTOR');
        const existing = await prisma.dealerStaff.create({ data: { userId: user.id, dealerProfileId: profile.id, role: 'FINANCE_MANAGER' } });
        const first = await invitation(user);
        await service.acceptInvite(first.token, user.id);
        expect((await prisma.dealerStaff.findUniqueOrThrow({ where: { id: existing.id } })).role).toBe('FINANCE_MANAGER');
        await prisma.dealerStaff.update({ where: { id: existing.id }, data: { isActive: false } });
        const second = await invitation(user);
        await service.acceptInvite(second.token, user.id);
        expect(await prisma.dealerStaff.findUniqueOrThrow({ where: { id: existing.id } })).toMatchObject({ isActive: true, role: 'SALES_AGENT' });
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe('CONTRACTOR');
    });
    it.each([undefined, '', 'x'.repeat(257)])('rejects invalid invitation input without a database error', async token => {
        await expect(service.acceptInvite(token as any, owner.id)).rejects.toMatchObject({ status: 400 });
    });
    it('simultaneous acceptance consumes one token and creates one membership', async () => {
        const user = await person();
        const invite = await invitation(user);
        const results = await Promise.allSettled([service.acceptInvite(invite.token, user.id), service.acceptInvite(invite.token, user.id)]);
        expect(results.filter(row => row.status === 'fulfilled')).toHaveLength(1);
        const rejected = results.find(row => row.status === 'rejected') as PromiseRejectedResult;
        expect(rejected.reason.getStatus()).toBe(404);
        expect(await prisma.dealerStaff.count({ where: { userId: user.id } })).toBe(1);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe('BUYER');
    });
    it('owner can renew an expired invitation without exposing the old token as valid', async () => {
        const email = 'renew-' + randomUUID() + '@invalid.example';
        const expired = await invitation({ email }, new Date(Date.now()-1000));
        const renewed: any = await work(owner.id, 'dealer:' + profile.id, () => service.inviteStaff(owner.id, { email, role: 'SALES_AGENT' } as any));
        expect(renewed.id).toBe(expired.id);
        expect(renewed.token).not.toBe(expired.token);
        expect(renewed.expiresAt.getTime()).toBeGreaterThan(Date.now());
        const user = await auth.register({ email, password: 'synthetic-local-only', role: 'BUYER' });
        users.push(user.id);
        await expect(service.acceptInvite(expired.token, user.id)).rejects.toThrow('already used');
        await service.acceptInvite(renewed.token, user.id);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe('BUYER');
    });
    it('inactive employer invitations cannot create staff membership', async () => {
        const employer = await person('DEALER');
        const inactive = await prisma.dealerProfile.create({ data: { userId: employer.id, companyName: 'Inactive synthetic', vatNumber: randomUUID(), isVerified: true, deletedAt: new Date() } });
        profiles.push(inactive.id);
        const user = await person();
        const invite = await prisma.dealerInvite.create({ data: { email: user.email, dealerProfileId: inactive.id, token: randomUUID(), expiresAt: new Date(Date.now()+60_000) } });
        await expect(service.acceptInvite(invite.token, user.id)).rejects.toThrow('active dealer');
        expect(await prisma.dealerStaff.count({ where: { userId: user.id } })).toBe(0);
    });
});
