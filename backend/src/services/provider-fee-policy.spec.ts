import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProviderFeePolicyService } from './provider-fee-policy.service';
import { PROVIDER_FEE_POLICY_VERSION, PROVIDER_FEE_POLICY_SHA256, PROVIDER_FEE_POLICY_TEXT } from './provider-fee-policy.document';
const owner = '10000000-0000-4000-8000-000000000001', contractor = '20000000-0000-4000-8000-000000000001';
const body = () => ({ expectedActorId: owner, version: PROVIDER_FEE_POLICY_VERSION, sha256: PROVIDER_FEE_POLICY_SHA256, accepted: true, channel: 'WEB' });
const receipt = () => ({ id: 'receipt-id', contractorId: contractor, actorUserId: owner, policyVersion: PROVIDER_FEE_POLICY_VERSION,
    documentSha256: PROVIDER_FEE_POLICY_SHA256, documentText: PROVIDER_FEE_POLICY_TEXT, channel: 'WEB', acceptedAt: new Date('2026-12-05T12:00:00Z') });
function fixture() {
    let saved: any = null;
    const config = { get: jest.fn((key:string) => key === 'TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED' ? 'true' : undefined) };
    const db: any = { $queryRaw: jest.fn(async (sql: any) => sql.sql.includes('FROM contractor_profiles') ? [{ id: contractor }] : saved ? [saved] : []),
        $executeRaw: jest.fn(async () => { saved = receipt(); return 1; }) };
    db.$transaction = jest.fn((run: any) => run(db));
    return { db, config, service: new ProviderFeePolicyService(db, config as any), setReceipt: (row: any) => { saved = row; } };
}
describe('Provider fee policy acceptance', () => {
    it.each([undefined, 'false', true, 'TRUE'])('defaults off and does not read data for flag %p', async value => {
        const f = fixture(); f.config.get.mockReturnValue(value as any);
        await expect(f.service.status(owner)).rejects.toBeInstanceOf(NotFoundException);
        await expect(f.service.accept(owner, body())).rejects.toBeInstanceOf(NotFoundException);
        expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it('does not solicit the earlier processing agreement in customer charge preview', async () => {
        const f=fixture();
        f.config.get.mockReturnValue('true');
        await expect(f.service.status(owner)).rejects.toBeInstanceOf(NotFoundException);
        await expect(f.service.accept(owner,body())).rejects.toBeInstanceOf(NotFoundException);
        expect(f.db.$transaction).not.toHaveBeenCalled();
    });
    it.each([null, {}, [], { ...body(), accepted: false }, { ...body(), accepted: 'true' },
        { ...body(), channel: 'ADMIN' }, { ...body(), channel: null }, { ...body(), actorUserId: owner },
        { ...body(), acceptedAt: '2026-01-01' }, { ...body(), contractorId: contractor }, { ...body(), expectedActorId: 'owner' }])(
        'rejects fabricated or non-explicit consent %p', async input => {
            const f = fixture(); await expect(f.service.accept(owner, input)).rejects.toBeInstanceOf(BadRequestException);
            expect(f.db.$transaction).not.toHaveBeenCalled();
        });
    it.each([{ ...body(), expectedActorId: contractor }, { ...body(), version: 'old-policy' }, { ...body(), sha256: '0'.repeat(64) }])(
        'requires fresh actor and document binding %p', async input => {
            const f = fixture(); await expect(f.service.accept(owner, input)).rejects.toBeInstanceOf(ConflictException);
            expect(f.db.$transaction).not.toHaveBeenCalled();
        });
    it('does not let staff, deleted accounts or profile-free accounts accept on behalf of an owner', async () => {
        const f = fixture(); f.db.$queryRaw.mockResolvedValue([]);
        await expect(f.service.accept(owner, body())).rejects.toBeInstanceOf(NotFoundException);
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('returns the canonical disclosure and no fabricated prior acceptance or activation', async () => {
        const f = fixture(); const result = await f.service.status(owner);
        expect(result).toEqual({ version: PROVIDER_FEE_POLICY_VERSION, sha256: PROVIDER_FEE_POLICY_SHA256,
            text: PROVIDER_FEE_POLICY_TEXT, expectedActorId: owner, acceptance: null, settlementActivated: false });
        expect(f.db.$executeRaw).not.toHaveBeenCalled();
    });
    it('persists the full server disclosure with database time and excludes client-supplied identity or amounts', async () => {
        const f = fixture(); const result = await f.service.accept(owner, body());
        const sql = f.db.$executeRaw.mock.calls[0][0];
        expect(sql.values).toEqual([expect.any(String), contractor, owner, PROVIDER_FEE_POLICY_VERSION, PROVIDER_FEE_POLICY_SHA256, PROVIDER_FEE_POLICY_TEXT, 'WEB']);
        expect(sql.sql).not.toContain('acceptedAt');
        expect(result).toEqual({ id: 'receipt-id', policyVersion: PROVIDER_FEE_POLICY_VERSION, documentSha256: PROVIDER_FEE_POLICY_SHA256, acceptedAt: '2026-12-05T12:00:00.000Z', channel: 'WEB' });
    });
    it('repeated acceptance preserves the original receipt, channel and time', async () => {
        const f = fixture(); const first = await f.service.accept(owner, body());
        const second = await f.service.accept(owner, { ...body(), channel: 'NATIVE' });
        expect(second).toEqual(first); expect(f.db.$executeRaw).toHaveBeenCalledTimes(1);
    });
    it.each(['contractorId', 'actorUserId', 'policyVersion', 'documentSha256', 'documentText', 'channel', 'acceptedAt'])(
        'fails closed on inconsistent stored %s', async key => {
            const f = fixture(); f.setReceipt({ ...receipt(), [key]: key === 'acceptedAt' ? new Date('invalid') : 'changed' });
            await expect(f.service.status(owner)).rejects.toBeInstanceOf(ConflictException);
            await expect(f.service.accept(owner, body())).rejects.toBeInstanceOf(ConflictException);
            expect(f.db.$executeRaw).not.toHaveBeenCalled();
        });
    it('never reports success if persistence cannot be verified', async () => {
        const f = fixture(); f.db.$executeRaw.mockImplementation(async () => 0);
        await expect(f.service.accept(owner, body())).rejects.toBeInstanceOf(ConflictException);
    });
});
