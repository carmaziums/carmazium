import { ServiceOperationsService, TRADEXCHANGE_DOCUMENT_BUCKET } from './service-operations.service';
import { ServiceOperationsController } from './service-operations.controller';

describe('Direct booking private completion evidence', () => {
    let db: any, operations: ServiceOperationsService, upload: jest.Mock, sign: jest.Mock;
    const file = { originalname: 'handover.jpg', mimetype: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]), size: 4 };
    beforeEach(() => {
        db = { serviceJob: { findUnique: jest.fn().mockResolvedValue({ contractorId: 'provider', marketplaceBooking: { completionPolicyVersion: 1 }, status: 'IN_PROGRESS', payment: { status: 'PAID' } }) },
            $queryRaw: jest.fn().mockResolvedValueOnce([{ count: 0 }]).mockResolvedValue([{ id: 'evidence', kind: 'PHOTO', storagePath: 'completion/job/private.jpg' }]) };
        operations = new ServiceOperationsService(db, {} as any, {} as any);
        upload = jest.fn().mockResolvedValue({ error: null }); sign = jest.fn().mockResolvedValue({ data: { signedUrl: 'https://private.invalid/signed' }, error: null });
        (operations as any).supabase = { storage: { from: jest.fn().mockReturnValue({ upload, createSignedUrl: sign, remove: jest.fn().mockResolvedValue({}) }) } };
    });
    it('uses private non-overwriting storage, signatures and no exposed storage path', async () => {
        const result = await operations.uploadCompletionEvidence('staff', 'provider', 'job', file);
        expect((operations as any).supabase.storage.from).toHaveBeenCalledWith(TRADEXCHANGE_DOCUMENT_BUCKET);
        expect(upload.mock.calls[0][0]).toMatch(/^completion\/job\/staff\/[a-f0-9-]+\.jpg$/);
        expect(upload.mock.calls[0][2]).toEqual({ contentType: 'image/jpeg', cacheControl: '0', upsert: false });
        expect(sign).toHaveBeenCalledWith('completion/job/private.jpg', 600);
        expect(result.storagePath).toBeUndefined(); expect(result.url).toBe('https://private.invalid/signed');
    });
    it.each(['other-provider','legacy','unpaid','disputed','completed','missing-file','spoofed-file','oversized','limit'])('rejects unsafe completion upload: %s', async reason => {
        let evidence: any = file, provider = 'provider';
        if (reason === 'other-provider') provider = 'other';
        if (reason === 'legacy') db.serviceJob.findUnique.mockResolvedValue({ contractorId: 'provider', marketplaceBooking: null });
        if (reason === 'unpaid') db.serviceJob.findUnique.mockResolvedValue({ contractorId: 'provider', marketplaceBooking: { completionPolicyVersion: 1 }, status: 'IN_PROGRESS', payment: { status: 'PENDING' } });
        if (['disputed','completed'].includes(reason)) db.serviceJob.findUnique.mockResolvedValue({ contractorId: 'provider', marketplaceBooking: { completionPolicyVersion: 1 }, status: reason.toUpperCase(), payment: { status: 'PAID' } });
        if (reason === 'missing-file') evidence = null;
        if (reason === 'spoofed-file') evidence = { ...file, buffer: Buffer.from('fake') };
        if (reason === 'oversized') evidence = { ...file, size: 11 * 1024 * 1024 };
        if (reason === 'limit') db.$queryRaw.mockReset().mockResolvedValue([{ count: 20 }]);
        await expect(operations.uploadCompletionEvidence('staff', provider, 'job', evidence)).rejects.toThrow();
        expect(upload).not.toHaveBeenCalled();
    });
    it('does not create evidence when private storage fails', async () => {
        upload.mockResolvedValue({ error: { message: 'synthetic outage' } });
        await expect(operations.uploadCompletionEvidence('staff', 'provider', 'job', file)).rejects.toThrow('securely');
        expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    });
    it('returns only safe evidence metadata and proof, not the uploader email or storage path', async () => {
        db.$queryRaw.mockReset().mockResolvedValueOnce([{ id: 'file', kind: 'PHOTO', label: 'Handover', storagePath: 'private', submittedByEmail: 'private@example.invalid', createdAt: new Date() }]).mockResolvedValueOnce([{ summary: 'Completed service', evidenceIds: ['file'] }]);
        const result = await operations.completionEvidence('job');
        expect(result.entries[0]).not.toHaveProperty('submittedByEmail'); expect(result.entries[0]).not.toHaveProperty('storagePath');
        expect(JSON.stringify(result)).not.toContain('hash'); expect(result.proof.summary).toBe('Completed service');
    });
});

describe('Completion evidence participant and staff boundaries', () => {
    let operations: any, services: any, team: any, controller: ServiceOperationsController;
    beforeEach(() => {
        operations = { completionEvidence: jest.fn(), customerCompletionEvidence: jest.fn(), uploadCompletionEvidence: jest.fn() };
        services = { getJob: jest.fn().mockResolvedValue({ customerId: 'customer', contractorId: 'assigned' }) };
        team = { tryResolveActor: jest.fn().mockResolvedValue({ contractorProfileId: 'assigned' }), assertJobPermission: jest.fn() };
        controller = new ServiceOperationsController(operations, services, team);
    });
    it('allows the customer read-only evidence access without requiring provider roles', async () => {
        team.tryResolveActor.mockResolvedValue(null);
        services.getJob.mockResolvedValue({ customerId: 'customer', viewerRole: 'customer' });
        await controller.completionEvidence({ id: 'customer', role: 'BUYER' }, 'job');
        expect(operations.customerCompletionEvidence).toHaveBeenCalledWith('customer', 'job'); expect(team.assertJobPermission).not.toHaveBeenCalled();
    });
    it('requires provider completion permission before uploads and forwards the resolved business identity', async () => {
        await controller.uploadCompletionEvidence({ id: 'staff' }, 'job', {}, {});
        expect(team.assertJobPermission).toHaveBeenCalledWith({ contractorProfileId: 'assigned' }, 'job', 'complete');
        expect(operations.uploadCompletionEvidence).toHaveBeenCalledWith('staff', 'assigned', 'job', {}, undefined);
    });
    it.each(['no-actor','staff-denied'])('rejects upload when %s', async reason => {
        if (reason === 'no-actor') team.tryResolveActor.mockResolvedValue(null);
        else team.assertJobPermission.mockRejectedValue(new Error('No completion permission'));
        await expect(controller.uploadCompletionEvidence({ id: 'outsider' }, 'job', {}, {})).rejects.toThrow();
        expect(operations.uploadCompletionEvidence).not.toHaveBeenCalled();
    });
    it('does not let an unrelated business read private completion evidence', async () => {
        team.tryResolveActor.mockResolvedValue({ contractorProfileId: 'other' });
        await expect(controller.completionEvidence({ id: 'outsider', role: 'DEALER' }, 'job')).rejects.toThrow();
        expect(operations.completionEvidence).not.toHaveBeenCalled();
    });
});
