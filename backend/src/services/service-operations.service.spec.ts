import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
    ServiceOperationsService,
    TRADEXCHANGE_DOCUMENT_BUCKET,
    hasExpectedTradeXchangeDocumentSignature,
} from './service-operations.service';

import { capabilityEvidenceVersion } from './capability-evidence-version';

describe('ServiceOperationsService', () => {
    let prisma: any;
    let services: any;
    let notifications: any;
    let service: ServiceOperationsService;

    beforeEach(() => {
        prisma = {
            contractorCapability: { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) },
            serviceJob: { findUnique: jest.fn() },
            $queryRaw: jest.fn(),
            $executeRaw: jest.fn().mockResolvedValue(0),
        };
        prisma.$transaction = jest.fn(async (work: any) => work({ ...prisma, $queryRaw: jest.fn().mockResolvedValue([]), $executeRawUnsafe: jest.fn().mockResolvedValue(0) }));
        services = { adminResolveDispute: jest.fn().mockResolvedValue({ ok: true }) };
        notifications = { create: jest.fn().mockResolvedValue({}) };
        service = new ServiceOperationsService(prisma, services, notifications);
    });

    it('rejects another account attempting to declare for a provider', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({ serviceType: 'INSPECTION', contractor: { userId: 'owner-1' } });
        await expect(service.declareProviderBusiness('attacker', 'cap-1', { accepted: true, registeredBusiness: true })).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.contractorCapability.update).not.toHaveBeenCalled();
    });

    it.each([{ accepted: false, registeredBusiness: true }, { accepted: true, registeredBusiness: false }, { accepted: true, registeredBusiness: true, businessName: '' }])('rejects incomplete declaration %j', async input => {
        prisma.contractorCapability.findUnique.mockResolvedValue({ serviceType: 'INSPECTION', contractor: { userId: 'owner-1' } });
        await expect(service.declareProviderBusiness('owner-1', 'cap-1', input)).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.contractorCapability.update).not.toHaveBeenCalled();
    });

    it('records the server-timed declaration without self-approving work or payouts', async () => {
        const cap = { id: 'cap-1', status: 'PENDING', serviceType: 'INSPECTION', contractor: { userId: 'owner-1' }, providerDeclaration: null };
        prisma.contractorCapability.findUnique.mockResolvedValue(cap);
        prisma.contractorCapability.update.mockImplementation(async ({ data }: any) => Object.assign(cap, data));
        prisma.$queryRaw.mockResolvedValue([]);
        jest.spyOn(service, 'providerCapabilityVerification').mockResolvedValue({} as any);
        await service.declareProviderBusiness('owner-1', 'cap-1', { accepted: true, registeredBusiness: true, businessName: 'Test', businessAddress: 'Test address', phone: '07000000000', acceptedAt: '2000-01-01', status: 'APPROVED' });
        expect(cap).toMatchObject({ status: 'PENDING', verificationStatus: 'IN_REVIEW', providerDeclaration: { acceptedBy: 'owner-1', registeredBusiness: true, version: 1 } });
        expect((cap.providerDeclaration as any).acceptedAt).not.toBe('2000-01-01');
        expect(prisma.$queryRaw.mock.calls.some(([sql]: any) => sql.sql.includes('INSERT INTO "service_case_entries"'))).toBe(true);
    });

    it('keeps an existing approved business and audit history while extra insurance is awaiting approval', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({
            id: 'cap-1',
            serviceType: 'DELIVERY',
            status: 'APPROVED',
            verificationStatus: 'VERIFIED',
            verificationCompletedAt: new Date('2026-10-01'),
            verificationExpiresAt: new Date('2027-01-01'),
            providerDeclaration: { version: 1, registeredBusiness: true, acceptedAt: new Date().toISOString() },
        });
        prisma.$queryRaw.mockResolvedValue([]);
        await (service as any).refreshCapabilityVerificationAfterMutation('cap-1', 'APPROVED', 'admin-1');
        const data = prisma.contractorCapability.update.mock.calls[0][0].data;
        expect(data.verificationStatus).toBe('REVERIFICATION_REQUIRED');
        expect(data.status).toBeUndefined();
        expect(data.verificationCompletedAt).toBeUndefined();
        expect(data.verificationExpiresAt).toBeUndefined();
        expect(data.reviewNote).toMatch(/reviewed again before taking new work/);
    });

    const pdf = {
        originalname: 'insurance.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7 secure test'),
        get size() { return this.buffer.length; },
    };

    it('does not let one provider upload to another provider application', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({
            id: 'cap-1',
            serviceType: 'DELIVERY',
            status: 'PENDING',
            contractor: { userId: 'owner-1' },
        });

        await expect(
            service.uploadProviderCapabilityDocument('other-user', 'cap-1', pdf, {
                evidenceType: 'DELIVERY_BUSINESS_INSURANCE',
                expiresAt: '2027-01-01',
            }),
        ).rejects.toBeInstanceOf(ForbiddenException);

        expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('blocks warranty owners from uploading, deleting or opening the verification workflow', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({
            id: 'warranty-cap', serviceType: 'WARRANTY', status: 'PENDING', contractor: { userId: 'owner' },
        });
        await expect(service.uploadProviderCapabilityDocument('owner', 'warranty-cap', pdf, { evidenceType: 'WARRANTY_PRODUCT_AUTHORITY' })).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.deleteProviderCapabilityDocument('owner', 'warranty-cap', 'entry')).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.providerCapabilityVerification('owner', 'warranty-cap')).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('recognises the allowed PDF and image signatures', () => {
        expect(hasExpectedTradeXchangeDocumentSignature(
            new Uint8Array(Buffer.from('%PDF-')),
            'application/pdf',
        )).toBe(true);
        expect(hasExpectedTradeXchangeDocumentSignature(
            new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
            'image/jpeg',
        )).toBe(true);
        expect(hasExpectedTradeXchangeDocumentSignature(
            new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            'image/png',
        )).toBe(true);
        expect(hasExpectedTradeXchangeDocumentSignature(
            new Uint8Array([
                0x52, 0x49, 0x46, 0x46,
                0x00, 0x00, 0x00, 0x00,
                0x57, 0x45, 0x42, 0x50,
            ]),
            'image/webp',
        )).toBe(true);
    });

    it('rejects spoofed file content', () => {
        const fake = new Uint8Array(Buffer.from('<script>alert(1)</script>'));
        expect(hasExpectedTradeXchangeDocumentSignature(fake, 'application/pdf')).toBe(false);
        expect(hasExpectedTradeXchangeDocumentSignature(fake, 'image/jpeg')).toBe(false);
        expect(hasExpectedTradeXchangeDocumentSignature(fake, 'image/png')).toBe(false);
        expect(hasExpectedTradeXchangeDocumentSignature(fake, 'image/webp')).toBe(false);
    });

    it('uploads an owning provider document only to the private bucket and returns a signed URL', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({
            id: 'cap-1',
            serviceType: 'DELIVERY',
            status: 'PENDING',
            contractor: { userId: 'owner-1' },
        });
        prisma.$queryRaw
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{
                id: 'entry-1',
                scope: 'CAPABILITY',
                kind: 'DOCUMENT',
                storagePath: 'capabilities/cap-1/owner-1/file.pdf',
            }]);

        const upload = jest.fn().mockResolvedValue({ error: null });
        const createSignedUrl = jest.fn().mockResolvedValue({
            data: { signedUrl: 'https://signed.example/private-file' },
            error: null,
        });
        const remove = jest.fn().mockResolvedValue({ error: null });
        const from = jest.fn().mockReturnValue({ upload, createSignedUrl, remove });
        (service as any).supabase = { storage: { from } };

        const result = await service.uploadProviderCapabilityDocument(
            'owner-1',
            'cap-1',
            pdf,
            {
                evidenceType: 'DELIVERY_BUSINESS_INSURANCE',
                label: 'Trade insurance',
                issuer: 'Example Insurer',
                reference: 'GIT-1',
                expiresAt: '2027-01-01',
            },
        );

        expect(from).toHaveBeenCalledWith(TRADEXCHANGE_DOCUMENT_BUCKET);
        expect(upload).toHaveBeenCalledWith(
            expect.stringMatching(/^capabilities\/cap-1\/owner-1\/.+\.pdf$/),
            pdf.buffer,
            expect.objectContaining({ contentType: 'application/pdf', upsert: false }),
        );
        expect(result.url).toBe('https://signed.example/private-file');

        // The production DB's legacy content_check only accepts nonblank
        // url/note. Private uploads must keep the URL NULL, and use a
        // non-sensitive internal note so the INSERT is not rolled back.
        const insertSql = prisma.$queryRaw.mock.calls[1][0];
        expect(insertSql.sql).toMatch(/INSERT INTO "service_case_entries"/);
        expect(insertSql.values).toContain('Private file attachment');
        expect(insertSql.values).toContain(null); // URL stays NULL, never a public file link
    });

    it('rejects a capability evidence type that does not belong to the service', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({
            id: 'cap-1',
            serviceType: 'INSPECTION',
            status: 'PENDING',
            contractor: { userId: 'owner-1' },
        });

        await expect(service.uploadProviderCapabilityDocument(
            'owner-1',
            'cap-1',
            pdf,
            { evidenceType: 'DELIVERY_GOODS_IN_TRANSIT', expiresAt: '2027-01-01' },
        )).rejects.toBeInstanceOf(BadRequestException);
    });

    it('requires an expiry date for insurance evidence', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({
            id: 'cap-1',
            serviceType: 'DELIVERY',
            status: 'PENDING',
            contractor: { userId: 'owner-1' },
        });

        await expect(service.uploadProviderCapabilityDocument(
            'owner-1',
            'cap-1',
            pdf,
            { evidenceType: 'DELIVERY_BUSINESS_INSURANCE' },
        )).rejects.toBeInstanceOf(BadRequestException);
    });

    it('does not allow a provider to delete reviewed verification evidence', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({
            id: 'cap-1',
            serviceType: 'DELIVERY',
            status: 'PENDING',
            contractor: { userId: 'owner-1' },
        });
        prisma.$queryRaw.mockResolvedValueOnce([{
            id: 'entry-1',
            storagePath: 'capabilities/cap-1/owner-1/file.pdf',
            submittedById: 'owner-1',
            kind: 'DOCUMENT',
            evidenceStatus: 'APPROVED',
        }]);

        await expect(
            service.deleteProviderCapabilityDocument('owner-1', 'cap-1', 'entry-1'),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects any client-supplied external attachment URL', async () => {
        prisma.serviceJob.findUnique.mockResolvedValue({ id: 'job-1', status: 'DISPUTED' });

        await expect(service.adminAddDisputeEntry('admin-1', 'job-1', {
            kind: 'DOCUMENT',
            url: 'https://example.com/insurance.pdf',
        } as any)).rejects.toBeInstanceOf(BadRequestException);

        expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('returns an admin job with case, settlement and payment audit history', async () => {
        prisma.serviceJob.findUnique.mockResolvedValue({ id: 'job-1', status: 'DISPUTED', title: 'Vehicle move' });
        prisma.$queryRaw
            .mockResolvedValueOnce([{
                id: 'entry-1',
                scope: 'DISPUTE',
                note: 'Photos reviewed',
                storagePath: null,
            }])
            .mockResolvedValueOnce([{
                id: 'settlement-1',
                status: 'REQUIRES_RECONCILIATION',
                outcome: 'REFUND',
            }])
            .mockResolvedValueOnce([{
                id: 'audit-1',
                fromStatus: 'PENDING',
                toStatus: 'PAID',
            }]);

        const result = await service.adminJobDetail('job-1');

        expect(result.id).toBe('job-1');
        expect(result.caseEntries).toHaveLength(1);
        expect(result.caseEntries[0].storagePath).toBeUndefined();
        expect(result.settlementOperations).toEqual([
            expect.objectContaining({ id: 'settlement-1', status: 'REQUIRES_RECONCILIATION' }),
        ]);
        expect(result.paymentAuditEvents).toEqual([
            expect.objectContaining({ id: 'audit-1', toStatus: 'PAID' }),
        ]);
    });

    it('creates the durable settlement operation before calling the money resolver', async () => {
        prisma.serviceJob.findUnique.mockResolvedValue({
            id: 'job-1',
            status: 'DISPUTED',
            payment: { id: 'payment-1', status: 'PAID', stripeTransferId: null },
        });
        prisma.$queryRaw
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ id: 'settlement-1', status: 'STARTED' }])
            .mockResolvedValueOnce([{ id: 'resolution-1' }]);
        services.adminResolveDispute.mockImplementation(async () => {
            prisma.serviceJob.findUnique.mockResolvedValue({ id: 'job-1', status: 'CANCELLED', payment: { id: 'payment-1', jobId: 'job-1', status: 'REFUNDED', stripeRefundStatus: 'succeeded' } });
            return { success: true, refundId: 're_1' };
        });

        const result = await service.adminResolveDispute('admin-1', 'job-1', {
            outcome: 'REFUND',
            note: 'Damage evidence supports the customer.',
        });

        expect(services.adminResolveDispute).toHaveBeenCalledWith('admin-1', 'job-1', {
            outcome: 'REFUND',
            note: 'Damage evidence supports the customer.',
        });
        expect(prisma.$queryRaw.mock.invocationCallOrder[1])
            .toBeLessThan(services.adminResolveDispute.mock.invocationCallOrder[0]);
        expect(prisma.$executeRaw).toHaveBeenCalled();
        expect(result).toEqual(expect.objectContaining({
            success: true,
            settlementOperationId: 'settlement-1',
            externalReference: 're_1',
        }));
    });

    it('marks a failed settlement for reconciliation when the Stripe/DB claim remains held', async () => {
        prisma.serviceJob.findUnique
            .mockResolvedValueOnce({
                id: 'job-1',
                status: 'DISPUTED',
                payment: { id: 'payment-1', status: 'PAID', stripeTransferId: null },
            })
            .mockResolvedValue({
                id: 'job-1',
                status: 'DISPUTED',
                payment: {
                    id: 'payment-1',
                    status: 'PAID',
                    stripeTransferId: 'claim:refund:payment-1',
                },
            });
        prisma.$queryRaw
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([{ id: 'settlement-1', status: 'STARTED' }]);
        services.adminResolveDispute.mockRejectedValue(new Error('database finalization failed'));

        await expect(service.adminResolveDispute('admin-1', 'job-1', {
            outcome: 'REFUND',
        })).rejects.toThrow('database finalization failed');

        const values = prisma.$executeRaw.mock.calls.flatMap((call: any[]) => call[0]?.values ?? []);
        expect(values).toContain('REQUIRES_RECONCILIATION');
    });


    it.each(['REFUND', 'PARTIAL_REFUND', 'RELEASE'] as const)('does not report failed historical refund as already-resolved %s', async outcome => {
        prisma.serviceJob.findUnique.mockResolvedValue({ id: 'job-1', status: outcome === 'REFUND' ? 'CANCELLED' : 'RELEASED',
            payment: { id: 'payment-1', status: outcome === 'REFUND' ? 'REFUNDED' : 'RELEASED', refundedAt: new Date(),
                stripeRefundStatus: 'failed', refundAmountPence: 2000, stripeTransferId: 'tr_1' } });
        prisma.$queryRaw.mockResolvedValue([{ id: 'settlement-1', status: 'SUCCEEDED' }]);
        await expect(service.adminResolveDispute('admin-1', 'job-1', { outcome, refundAmountPence: 2000 }))
            .rejects.toThrow('manual Stripe reconciliation');
        expect(prisma.$queryRaw).not.toHaveBeenCalled();
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
        expect(services.adminResolveDispute).not.toHaveBeenCalled();
    });
    it.each(['REFUND', 'PARTIAL_REFUND', 'RELEASE'] as const)('records %s race with late refund failure as requiring reconciliation', async outcome => {
        prisma.serviceJob.findUnique.mockResolvedValueOnce({ id: 'job-1', status: 'DISPUTED',
            payment: { id: 'payment-1', status: 'PAID', stripeTransferId: null } })
            .mockResolvedValue({ id: 'job-1', status: outcome === 'REFUND' ? 'CANCELLED' : 'RELEASED',
                payment: { id: 'payment-1', status: outcome === 'REFUND' ? 'REFUNDED' : 'RELEASED', stripeTransferId: 'tr_1',
                    refundedAt: new Date(), stripeRefundStatus: 'failed', refundAmountPence: 2000 } });
        prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'settlement-1', status: 'STARTED' }]);
        services.adminResolveDispute.mockRejectedValue(new Error('refund requires manual review'));
        await expect(service.adminResolveDispute('admin-1', 'job-1', { outcome, refundAmountPence: 2000 })).rejects.toThrow('manual review');
        const values = prisma.$executeRaw.mock.calls.flatMap((call: any[]) => call[0]?.values ?? []);
        expect(values).toContain('REQUIRES_RECONCILIATION');
        expect(values).not.toContain('SUCCEEDED');
    });

    it('does not allow dispute evidence deletion after the case is resolved', async () => {
        prisma.serviceJob.findUnique.mockResolvedValue({ id: 'job-1', status: 'RELEASED' });

        await expect(service.adminDeleteDisputeDocument('job-1', 'entry-1'))
            .rejects.toBeInstanceOf(BadRequestException);

        expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('returns Finance/Warranty recipient detail and normalises representative APR', async () => {
        prisma.$queryRaw
            .mockResolvedValueOnce([{ id: 'lead-1', serviceType: 'FINANCE', status: 'OPEN' }])
            .mockResolvedValueOnce([
                { id: 'recipient-1', status: 'RESPONDED', representativeApr: '7.9', businessName: 'Finance Co' },
                { id: 'recipient-2', status: 'VIEWED', representativeApr: null, businessName: 'Other Co' },
            ]);

        const result = await service.adminLeadDetail('lead-1');

        expect(result.recipientCount).toBe(2);
        expect(result.responseCount).toBe(1);
        expect(result.recipients[0].representativeApr).toBe(7.9);
    });

    it.each([
        { evidenceValidFrom: new Date(Date.now() + 86400000) },
        { evidenceValidFrom: 'invalid' },
        { evidenceExpiresAt: 'invalid' },
    ])('rejects evidence approval outside a valid current window before any write: %j', async dates => {
        prisma.contractorCapability.findUnique.mockResolvedValue({ id: 'cap-1', serviceType: 'INSPECTION', status: 'APPROVED' });
        prisma.$queryRaw.mockResolvedValue([{ id: 'new-document', kind: 'DOCUMENT', evidenceType: 'INSPECTION_PUBLIC_LIABILITY', evidenceStatus: 'PENDING', evidenceExpiresAt: new Date(Date.now() + 365 * 86400000), ...dates }]);
        prisma.$transaction = jest.fn();
        const displayed = await prisma.$queryRaw();
        await expect(service.adminReviewCapabilityEvidence('admin-1', 'cap-1', 'new-document', { status: 'APPROVED', expectedVersion: capabilityEvidenceVersion(displayed[0]) })).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.$executeRaw).not.toHaveBeenCalled();
        expect(prisma.contractorCapability.update).not.toHaveBeenCalled();
    });

    it.each(['APPROVED', 'REJECTED'] as const)('requires the displayed evidence version before %s', async status => {
        prisma.contractorCapability.findUnique.mockResolvedValue({ id: 'cap-1', serviceType: 'INSPECTION', status: 'APPROVED' });
        prisma.$queryRaw.mockResolvedValue([{ id: 'doc', kind: 'DOCUMENT', evidenceType: 'INSPECTION_PUBLIC_LIABILITY', evidenceStatus: 'PENDING' }]);
        prisma.$transaction = jest.fn();
        await expect(service.adminReviewCapabilityEvidence('admin', 'cap-1', 'doc', { status } as any)).rejects.toBeInstanceOf(ConflictException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.contractorCapability.update).not.toHaveBeenCalled();
    });
    it('accepts advance renewal uploads as pending without replacing existing business approval', async () => {
        prisma.contractorCapability.findUnique.mockResolvedValue({ id: 'cap-1', serviceType: 'DELIVERY', status: 'APPROVED', verificationStatus: 'VERIFIED', contractor: { userId: 'owner-1' } });
        jest.spyOn(service as any, 'listCapabilityEvidence').mockResolvedValue([]);
        const upload = jest.spyOn(service as any, 'uploadDocument').mockResolvedValue({ id: 'future-document' });
        const validFrom = new Date(Date.now() + 86400000).toISOString();
        const expiresAt = new Date(Date.now() + 365 * 86400000).toISOString();
        await expect(service.uploadProviderCapabilityDocument('owner-1', 'cap-1', pdf, { evidenceType: 'DELIVERY_BUSINESS_INSURANCE', validFrom, expiresAt })).resolves.toEqual({ id: 'future-document' });
        expect(upload.mock.calls[0][5]).toMatchObject({ status: 'PENDING', validFrom: new Date(validFrom), expiresAt: new Date(expiresAt) });
        expect(prisma.contractorCapability.update).not.toHaveBeenCalled();
    });

});
