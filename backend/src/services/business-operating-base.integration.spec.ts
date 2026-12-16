import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';
import { BusinessOperatingBaseService } from './business-operating-base.service';

const integration = process.env.TRADE_POSTGRES_TEST === '1' ? describe : describe.skip;
integration('Private operating-base phase 1: real PostgreSQL authority and invalidation', () => {
    let db: PrismaService, service: BusinessOperatingBaseService, documents: any;
    let owner: any, admin: any, staff: any, outsider: any, business: any, kyc: any, provider: any, capability: any;
    const scope = <T>(userId: string, workspace: string, fn: () => T): T =>
        dealerWorkspaceRequests.run({ user: { id: userId }, headers: { 'x-carmazium-workspace': workspace } }, fn);
    const own = <T>(fn: () => T): T => scope(owner.id, 'dealer:' + business.id, fn);
    const proofPath = (id: string) => id + '/proofOfAddress/' + randomUUID() + '.pdf';
    const user = (role: any) => db.user.create({ data: { email: 'operating-base-' + randomUUID() + '@invalid.example',
        passwordHash: 'SYNTHETIC', role, isEmailVerified: true } });
    const createKyc = (id: string) => db.dealerKyc.create({ data: { dealerProfileId: id, companyHouseName: 'Synthetic business',
        representativeName: 'Synthetic owner', representativePosition: 'Owner', vatNumber: randomUUID(),
        companyRegistrationNumber: 'SYNTHETIC', personOfSignificantControl: 'Synthetic owner', directorName: 'Synthetic owner',
        businessWebsite: 'https://example.invalid', businessRegisteredAddress: '10 Synthetic Road, Birmingham B19 1ES',
        tradingAddress: '20 Synthetic Road, Birmingham B19 1ES', proofOfAddressPath: proofPath(id) } });
    const input = async (addressSource = 'BUSINESS_ADDRESS') => ({
        expectedRevision: (await own(() => service.get(owner.id, capability.id))).currentRevision,
        addressSource, latitude: 52.49, longitude: -1.91, accuracyMetres: 10,
        capturedAt: new Date().toISOString(), firstPartyAtPremises: true, useExistingPrivateAddressProof: true,
    });
    const submit = async (addressSource = 'BUSINESS_ADDRESS') => own(async () =>
        service.submit(owner.id, capability.id, await input(addressSource)));
    const reviewInput = (submission: any, decision = 'APPROVED') => ({ expectedRevision: submission.revision,
        expectedReviewVersion: submission.reviewVersion, decision, evidenceReviewed: true, pointCorroborated: true,
        reviewNote: 'Synthetic reviewed address proof and first-party premises capture.' });
    const approve = (submission: any) => service.review(admin.id, capability.id, submission.id, reviewInput(submission));
    beforeAll(async () => {
        const url = new URL(process.env.DATABASE_URL || '');
        if (url.hostname !== '127.0.0.1' || url.port !== '5432' || ![
            '/carmazium_damage_qa', '/carmazium_damage_qa_operating_base_20261205',
        ].includes(url.pathname)) throw Error('Disposable local CI database only');
        db = new PrismaService();
        // Both migrations must run after db push: Prisma does not install our SQL guards.
        for (const migration of [
            '20261205040000_business_operating_base_phase_one',
            '20261205050000_business_operating_base_withdrawal',
        ]) {
            const sql = readFileSync(resolve(__dirname, '../../prisma/migrations', migration, 'migration.sql'), 'utf8');
            for (const statement of sql.split('-- statement-break')) if (statement.trim()) await db.$executeRawUnsafe(statement);
        }
    });
    beforeEach(async () => {
        [owner, admin, staff, outsider] = await Promise.all([user('DEALER'), user('ADMIN'), user('BUYER'), user('DEALER')]);
        business = await db.dealerProfile.create({ data: { userId: owner.id, companyName: 'Synthetic operating business',
            vatNumber: randomUUID(), businessAddress: '10 Synthetic Road, Birmingham B19 1ES' } });
        kyc = await createKyc(business.id);
        await db.dealerStaff.create({ data: { userId: staff.id, dealerProfileId: business.id, role: 'ADMIN' } });
        provider = await db.contractorProfile.create({ data: { userId: owner.id, businessName: 'Synthetic operating business',
            serviceTypes: ['DELIVERY'], certifications: [] } });
        capability = await db.contractorCapability.create({ data: { contractorId: provider.id, serviceType: 'DELIVERY' } });
        // Storage signing is synthetic; no existing storage object or external provider is touched.
        documents = { signPath: jest.fn().mockResolvedValue('https://example.invalid/private-proof?token=synthetic') };
        service = new BusinessOperatingBaseService(db, documents);
    });
    afterAll(async () => { await db?.$disconnect(); });

    it('installs the named composite audit FK, unique bindings and guards after Prisma db push', async () => {
        const constraints = await db.$queryRaw<any[]>(Prisma.sql`SELECT conname, pg_get_constraintdef(oid) AS definition
            FROM pg_constraint WHERE conrelid = 'business_operating_base_withdrawals'::regclass`);
        expect(constraints.find(value => value.conname === 'operating_base_withdrawal_submission_revision_fkey')?.definition)
            .toBe('FOREIGN KEY ("submissionId", "submissionRevision") REFERENCES business_operating_base_submissions(id, revision) ON UPDATE CASCADE ON DELETE RESTRICT');
        expect(constraints.filter(value => ['operating_base_withdrawal_revision', 'operating_base_withdrawal_version',
            'operating_base_withdrawal_reason'].includes(value.conname))).toHaveLength(3);
        const indexes = await db.$queryRaw<any[]>(Prisma.sql`SELECT indexname, indexdef FROM pg_indexes
            WHERE tablename IN ('business_operating_base_submissions', 'business_operating_base_withdrawals')`);
        expect(indexes.find(value => value.indexname === 'operating_base_submission_id_revision')?.indexdef)
            .toContain('UNIQUE INDEX operating_base_submission_id_revision');
        expect(indexes.some(value => value.indexdef.includes('UNIQUE INDEX') &&
            value.indexdef.includes('business_operating_base_withdrawals') && value.indexdef.endsWith('("submissionId")'))).toBe(true);
        const [guards] = await db.$queryRaw<any[]>(Prisma.sql`SELECT
            (SELECT count(*)::int FROM pg_trigger WHERE tgname LIKE 'business_operating_base_%') AS triggers,
            (SELECT count(*)::int FROM pg_constraint WHERE conname LIKE 'operating_base_%' AND contype = 'c') AS checks`);
        expect(guards).toEqual({ triggers: 5, checks: 17 });
    });
    it('stores only unverified first-party evidence and exposes no raw private path', async () => {
        const submission = await submit();
        expect(submission.status).toBe('UNVERIFIED');
        expect(submission.point.source).toBe('FIRST_PARTY_DEVICE');
        const stored = await db.businessOperatingBaseSubmission.findUniqueOrThrow({ where: { id: submission.id } });
        expect(stored.evidencePath).toBe(kyc.proofOfAddressPath);
        const view = await own(() => service.get(owner.id, capability.id));
        expect(view).toMatchObject({ radiusCoverageEnabled: false, privateProofAvailable: true });
        expect(JSON.stringify(view)).not.toContain(kyc.proofOfAddressPath);
        expect(JSON.stringify(view)).not.toContain('evidencePath');
        expect((await service.get(admin.id, capability.id, true)).submissions[0].id).toBe(submission.id);
        expect(await own(() => service.proofPreview(owner.id, capability.id, submission.id))).toEqual({
            url: 'https://example.invalid/private-proof?token=synthetic',
        });
    });
    it('denies staff, Personal, sibling selection, outsiders and non-admin review', async () => {
        const submission = await submit(), payload = await input();
        for (const actor of [staff, outsider]) {
            await expect(scope(actor.id, 'dealer:' + business.id, () => service.get(actor.id, capability.id))).rejects.toBeInstanceOf(ForbiddenException);
            await expect(scope(actor.id, 'dealer:' + business.id, () => service.submit(actor.id, capability.id, payload))).rejects.toBeInstanceOf(ForbiddenException);
            await expect(scope(actor.id, 'dealer:' + business.id, () => service.proofPreview(actor.id, capability.id, submission.id))).rejects.toBeInstanceOf(ForbiddenException);
        }
        for (const workspace of ['personal', 'dealer:another-business']) {
            await expect(scope(owner.id, workspace, () => service.get(owner.id, capability.id))).rejects.toBeInstanceOf(ForbiddenException);
        }
        await expect(service.review(owner.id, capability.id, submission.id, reviewInput(submission))).rejects.toBeInstanceOf(ForbiddenException);
        expect(documents.signPath).not.toHaveBeenCalled();
    });
    it('approves the exact revision without enabling radius, publication or the capability', async () => {
        const submission = await submit();
        expect((await approve(submission)).status).toBe('APPROVED');
        expect((await own(() => service.get(owner.id, capability.id))).radiusCoverageEnabled).toBe(false);
        expect((await db.contractorCapability.findUniqueOrThrow({ where: { id: capability.id } })).status).toBe('PENDING');
        expect(await db.serviceOfferingRevision.count({ where: { capabilityId: capability.id } })).toBe(0);
        await expect(approve(submission)).rejects.toBeInstanceOf(ConflictException);
    });
    it('invalidates a reviewed base on A-to-B-to-A business address edits and retains immutable history', async () => {
        const submission = await submit(); await approve(submission);
        for (const address of ['30 Synthetic Street, Birmingham B19 1ES', business.businessAddress]) {
            await db.dealerProfile.update({ where: { id: business.id }, data: { businessAddress: address } });
        }
        const state = await own(() => service.get(owner.id, capability.id));
        expect(state.currentRevision).toBe(submission.revision + 2);
        expect(state.submissions[0]).toMatchObject({ status: 'STALE', review: { decision: 'APPROVED' } });
        const replacement = await submit();
        expect(replacement.status).toBe('UNVERIFIED');
        expect((await own(() => service.get(owner.id, capability.id))).submissions).toHaveLength(2);
        await expect(approve(submission)).rejects.toBeInstanceOf(ConflictException);
        await expect(db.businessOperatingBaseSubmission.update({ where: { id: submission.id }, data: { latitude: 53 } })).rejects.toThrow('append-only');
        const prior = await db.businessOperatingBaseReview.findUniqueOrThrow({ where: { submissionId: submission.id } });
        await expect(db.businessOperatingBaseReview.delete({ where: { id: prior.id } })).rejects.toThrow('append-only');
        await expect(db.dealerProfile.update({ where: { id: business.id }, data: { operatingBaseRevision: 0 } })).rejects.toThrow('cannot decrease');
    });
    it('invalidates trading-address and proof replacements but ignores unrelated and unchanged metadata', async () => {
        const submission = await submit('KYC_TRADING_ADDRESS'); await approve(submission);
        await db.dealerProfile.update({ where: { id: business.id }, data: { companyName: 'Renamed display only', businessAddress: business.businessAddress } });
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { representativeName: 'Corrected name', tradingAddress: kyc.tradingAddress,
            documentStatuses: { businessWebsite: { status: 'APPROVED' } } } });
        expect((await own(() => service.get(owner.id, capability.id))).currentRevision).toBe(submission.revision);
        for (const address of ['40 Synthetic Road, Birmingham B19 1ES', kyc.tradingAddress]) {
            await db.dealerKyc.update({ where: { id: kyc.id }, data: { tradingAddress: address } });
        }
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { proofOfAddressPath: proofPath(business.id) } });
        const state = await own(() => service.get(owner.id, capability.id));
        expect(state.currentRevision).toBe(submission.revision + 3);
        expect(state.submissions[0].status).toBe('STALE');
        await expect(own(() => service.proofPreview(owner.id, capability.id, submission.id))).rejects.toBeInstanceOf(ConflictException);
    });
    it('invalidates both sides of KYC reassignment and rejects the former business private proof path', async () => {
        const submission = await submit();
        const other = await db.dealerProfile.create({ data: { userId: outsider.id, companyName: 'Other synthetic business',
            vatNumber: randomUUID(), businessAddress: business.businessAddress } });
        const otherProvider = await db.contractorProfile.create({ data: { userId: outsider.id, serviceTypes: ['DELIVERY'], certifications: [] } });
        const otherCapability = await db.contractorCapability.create({ data: { contractorId: otherProvider.id, serviceType: 'DELIVERY' } });
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { dealerProfileId: other.id } });
        const previous = await own(() => service.get(owner.id, capability.id));
        const moved = await scope(outsider.id, 'dealer:' + other.id, () => service.get(outsider.id, otherCapability.id));
        expect(previous.currentRevision).toBe(submission.revision + 1);
        expect(moved.currentRevision).toBe(1);
        expect(moved.privateProofAvailable).toBe(false);
        await expect(scope(outsider.id, 'dealer:' + other.id, async () => service.submit(outsider.id, otherCapability.id, {
            ...(await input()), expectedRevision: moved.currentRevision,
        }))).rejects.toThrow('private proof');
        await db.dealerKyc.delete({ where: { id: kyc.id } });
        expect((await db.dealerProfile.findUniqueOrThrow({ where: { id: other.id } })).operatingBaseRevision).toBe(2);
    });
    it.each(['proof', 'proof-review', 'owner-disabled', 'admin-demoted', 'capability-moved'])(
        'rechecks current authority and proof after signing yields: %s', async change => {
            const submission = await submit();
            documents.signPath.mockImplementation(async () => {
                if (change === 'proof') await db.dealerKyc.update({ where: { id: kyc.id }, data: { proofOfAddressPath: proofPath(business.id) } });
                if (change === 'proof-review') await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: { proofOfAddress: { status: 'REJECTED', note: 'Current evidence rejected' } } } });
                if (change === 'owner-disabled') await db.user.update({ where: { id: owner.id }, data: { deletedAt: new Date() } });
                if (change === 'admin-demoted') await db.user.update({ where: { id: admin.id }, data: { role: 'BUYER' } });
                if (change === 'capability-moved') {
                    const otherBusiness = await db.dealerProfile.create({ data: { userId: outsider.id, companyName: 'Other business',
                        vatNumber: randomUUID(), businessAddress: business.businessAddress } });
                    const otherProvider = await db.contractorProfile.create({ data: { userId: outsider.id, serviceTypes: ['DELIVERY'], certifications: [] } });
                    await db.contractorCapability.update({ where: { id: capability.id }, data: { contractorId: otherProvider.id } });
                    expect(otherBusiness.id).not.toBe(business.id);
                }
                return 'https://example.invalid/must-not-return';
            });
            const preview = change === 'admin-demoted' || change === 'capability-moved'
                ? service.proofPreview(admin.id, capability.id, submission.id, true)
                : own(() => service.proofPreview(owner.id, capability.id, submission.id));
            await expect(preview).rejects.toThrow();
        });
    it('never revives approval after proof-status or private-path A-to-B-to-A changes', async () => {
        const approved = { proofOfAddress: { status: 'APPROVED', note: '' } };
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: approved } });
        const submission = await submit(); await approve(submission);
        await db.dealerKyc.update({ where: { id: kyc.id }, data: {
            documentStatuses: { proofOfAddress: { status: 'REJECTED', note: 'Address proof is no longer valid' } },
        } });
        let state = await own(() => service.get(owner.id, capability.id));
        expect(state.currentRevision).toBe(submission.revision + 1);
        expect(state.privateProofAvailable).toBe(false);
        expect(state.submissions[0].status).toBe('STALE');
        await expect(approve(submission)).rejects.toBeInstanceOf(ConflictException);
        await expect(submit()).rejects.toThrow('rejected');
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: approved } });
        state = await own(() => service.get(owner.id, capability.id));
        expect(state.currentRevision).toBe(submission.revision + 2);
        expect(state.submissions[0].status).toBe('STALE');
        const replacement = await submit(); await approve(replacement);
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { proofOfAddressPath: proofPath(business.id) } });
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { proofOfAddressPath: kyc.proofOfAddressPath } });
        state = await own(() => service.get(owner.id, capability.id));
        expect(state.currentRevision).toBe(replacement.revision + 2);
        expect(state.submissions.every(value => value.status === 'STALE')).toBe(true);
        await expect(approve(replacement)).rejects.toBeInstanceOf(ConflictException);
    });
    it.each([{ proofOfAddress: { status: 'UNKNOWN' } }, { proofOfAddress: [] }, 'invalid-container'])(
        'invalidates malformed proof metadata without revival after restoration: %p', async invalid => {
            const submission = await submit(); await approve(submission);
            await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: invalid } });
            let state = await own(() => service.get(owner.id, capability.id));
            expect(state.currentRevision).toBe(submission.revision + 1);
            expect(state.privateProofAvailable).toBe(false);
            await expect(submit()).rejects.toThrow('invalid');
            await expect(approve(submission)).rejects.toBeInstanceOf(ConflictException);
            await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: Prisma.JsonNull } });
            state = await own(() => service.get(owner.id, capability.id));
            expect(state.currentRevision).toBe(submission.revision + 2);
            expect(state.submissions[0].status).toBe('STALE');
        });

    it('rejects stale display versions and permits only one concurrent immutable decision', async () => {
        const submission = await submit();
        await expect(service.review(admin.id, capability.id, submission.id, {
            ...reviewInput(submission), expectedReviewVersion: 'a'.repeat(64),
        })).rejects.toBeInstanceOf(ConflictException);
        const results = await Promise.allSettled([
            approve(submission),
            service.review(admin.id, capability.id, submission.id, reviewInput(submission, 'REJECTED')),
        ]);
        expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
        expect(await db.businessOperatingBaseReview.count({ where: { submissionId: submission.id } })).toBe(1);
    });
    const withdrawalInput = (submission: any) => ({ expectedRevision: submission.revision,
        expectedReviewVersion: submission.reviewVersion, reason: 'Current premises verification explicitly withdrawn.' });
    const withdraw = (submission: any) => service.withdraw(admin.id, capability.id, submission.id, withdrawalInput(submission));

    it('withdraws atomically without changing approval history, and never revives the old submission', async () => {
        const submission = await submit(); await approve(submission);
        const priorReview = await db.businessOperatingBaseReview.findUniqueOrThrow({ where: { submissionId: submission.id } });
        const result = await withdraw(submission);
        expect(result).toMatchObject({ businessId: business.id, currentRevision: submission.revision + 1,
            submission: { status: 'WITHDRAWN', review: { decision: 'APPROVED' },
                withdrawal: { withdrawnById: admin.id, revokedRevision: submission.revision + 1 } } });
        expect(await db.businessOperatingBaseReview.findUniqueOrThrow({ where: { submissionId: submission.id } })).toEqual(priorReview);
        expect((await service.resolveApprovedBases([business.id])).size).toBe(0);
        await expect(withdraw(submission)).rejects.toBeInstanceOf(ConflictException);
        await expect(approve(submission)).rejects.toBeInstanceOf(ConflictException);
        await expect(own(() => service.proofPreview(owner.id, capability.id, submission.id))).rejects.toBeInstanceOf(ConflictException);
        for (const address of ['30 Synthetic Street, Birmingham B19 1ES', business.businessAddress]) {
            await db.dealerProfile.update({ where: { id: business.id }, data: { businessAddress: address } });
        }
        const history = await own(() => service.get(owner.id, capability.id));
        expect(history.submissions[0].status).toBe('WITHDRAWN');
        expect(JSON.stringify(history)).not.toContain(kyc.proofOfAddressPath);
        const replacement = await submit(); await approve(replacement);
        expect((await service.resolveApprovedBases([business.id])).get(business.id)?.submissionId).toBe(replacement.id);
        expect(await db.businessOperatingBaseWithdrawal.count({ where: { submissionId: submission.id } })).toBe(1);
    });
    it('permits only one concurrent withdrawal and keeps the revision increment consistent with its audit', async () => {
        const submission = await submit(); await approve(submission);
        const outcomes = await Promise.allSettled([withdraw(submission), withdraw(submission)]);
        expect(outcomes.filter(value => value.status === 'fulfilled')).toHaveLength(1);
        const audit = await db.businessOperatingBaseWithdrawal.findUniqueOrThrow({ where: { submissionId: submission.id } });
        expect(audit.submissionRevision).toBe(submission.revision);
        expect(audit.revokedRevision).toBe(submission.revision + 1);
        expect((await db.dealerProfile.findUniqueOrThrow({ where: { id: business.id } })).operatingBaseRevision).toBe(audit.revokedRevision);
        await expect(db.businessOperatingBaseWithdrawal.update({ where: { id: audit.id }, data: { reason: 'Changed audit reason' } })).rejects.toThrow('append-only');
        await expect(db.businessOperatingBaseWithdrawal.delete({ where: { id: audit.id } })).rejects.toThrow('append-only');
    });
    it('binds withdrawal audit to the real submission revision and enforces increasing revision in SQL', async () => {
        const submission = await submit(); await approve(submission);
        const data = { submissionId: submission.id, submissionRevision: submission.revision,
            revokedRevision: submission.revision + 1, expectedReviewVersion: submission.reviewVersion,
            withdrawnById: admin.id, reason: 'Synthetic database constraint verification.' };
        await expect(db.businessOperatingBaseWithdrawal.create({ data: { ...data, submissionRevision: submission.revision + 1,
            revokedRevision: submission.revision + 2 } })).rejects.toThrow();
        await expect(db.businessOperatingBaseWithdrawal.create({ data: { ...data, revokedRevision: submission.revision } })).rejects.toThrow();
        expect(await db.businessOperatingBaseWithdrawal.count({ where: { submissionId: submission.id } })).toBe(0);
        expect((await service.resolveApprovedBases([business.id])).has(business.id)).toBe(true);
    });
    it('rejects non-admin, stale, rejected, unverified, mismatched-version and cross-business withdrawals', async () => {
        const submission = await submit();
        await expect(withdraw(submission)).rejects.toBeInstanceOf(ConflictException);
        await service.review(admin.id, capability.id, submission.id, reviewInput(submission, 'REJECTED'));
        await expect(withdraw(submission)).rejects.toBeInstanceOf(ConflictException);
        const approved = await submit(); await approve(approved);
        for (const actor of [owner, staff, outsider]) {
            await expect(service.withdraw(actor.id, capability.id, approved.id, withdrawalInput(approved))).rejects.toBeInstanceOf(ForbiddenException);
        }
        await expect(service.withdraw(admin.id, capability.id, approved.id, {
            ...withdrawalInput(approved), expectedReviewVersion: 'a'.repeat(64),
        })).rejects.toBeInstanceOf(ConflictException);
        await expect(service.withdraw(admin.id, capability.id, randomUUID(), withdrawalInput(approved))).rejects.toThrow('not found');
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { proofOfAddressPath: proofPath(business.id) } });
        await expect(withdraw(approved)).rejects.toBeInstanceOf(ConflictException);
        expect(await db.businessOperatingBaseWithdrawal.count({ where: { submissionId: approved.id } })).toBe(0);
    });
    it('rechecks admin authority after acquiring the business lock', async () => {
        const submission = await submit(); await approve(submission);
        const original = (service as any).lockedContext.bind(service);
        const lock = jest.spyOn(service as any, 'lockedContext').mockImplementation(async (...args: any[]) => {
            await db.user.update({ where: { id: admin.id }, data: { role: 'BUYER' } });
            return original(...args);
        });
        try { await expect(withdraw(submission)).rejects.toBeInstanceOf(ForbiddenException); }
        finally { lock.mockRestore(); }
        expect((await db.dealerProfile.findUniqueOrThrow({ where: { id: business.id } })).operatingBaseRevision).toBe(submission.revision);
        expect(await db.businessOperatingBaseWithdrawal.count({ where: { submissionId: submission.id } })).toBe(0);
    });
    it('resolves a bounded batch of canonical businesses without workspace impersonation or private proof output', async () => {
        const submission = await submit();
        expect((await service.resolveApprovedBases([business.id])).size).toBe(0);
        await approve(submission);
        const other = await db.dealerProfile.create({ data: { userId: outsider.id, companyName: 'Other synthetic business',
            vatNumber: randomUUID(), businessAddress: business.businessAddress } });
        await createKyc(other.id);
        const otherProvider = await db.contractorProfile.create({ data: { userId: outsider.id, serviceTypes: ['DELIVERY'], certifications: [] } });
        const otherCapability = await db.contractorCapability.create({ data: { contractorId: otherProvider.id, serviceType: 'DELIVERY' } });
        const otherSubmission = await scope(outsider.id, 'dealer:' + other.id, async () => {
            const state = await service.get(outsider.id, otherCapability.id);
            return service.submit(outsider.id, otherCapability.id, { ...(await input()), expectedRevision: state.currentRevision });
        });
        await service.review(admin.id, otherCapability.id, otherSubmission.id, reviewInput(otherSubmission));
        await expect(service.withdraw(admin.id, capability.id, otherSubmission.id, withdrawalInput(otherSubmission)))
            .rejects.toThrow('not found on this business');
        expect(await db.businessOperatingBaseWithdrawal.count({ where: { submissionId: otherSubmission.id } })).toBe(0);
        const batch = await scope(staff.id, 'personal', () => service.resolveApprovedBases([business.id, other.id, business.id, randomUUID()]));
        expect(batch.size).toBe(2);
        expect(batch.get(business.id)).toEqual({ businessId: business.id, revision: submission.revision, submissionId: submission.id,
            point: { latitude: 52.49, longitude: -1.91, accuracyMetres: 10 } });
        expect(batch.get(other.id)?.submissionId).toBe(otherSubmission.id);
        expect(JSON.stringify([...batch.values()])).not.toContain(kyc.proofOfAddressPath);
        expect(Object.keys(batch.get(business.id)!).sort()).toEqual(['businessId', 'point', 'revision', 'submissionId']);
        await withdraw(submission);
        expect([...(await service.resolveApprovedBases([business.id, other.id])).keys()]).toEqual([other.id]);
    });
    it.each(['business-address', 'kyc-address', 'proof', 'rejected-proof', 'unknown-proof', 'malformed-proof', 'deleted-owner', 'deleted-business'])(
        'omits unusable authority from internal snapshots: %s', async change => {
            const submission = await submit(); await approve(submission);
            if (change === 'business-address') await db.dealerProfile.update({ where: { id: business.id }, data: { businessAddress: 'Changed address B19 1ES' } });
            if (change === 'kyc-address') await db.dealerKyc.update({ where: { id: kyc.id }, data: { tradingAddress: 'Changed address B19 1ES' } });
            if (change === 'proof') await db.dealerKyc.update({ where: { id: kyc.id }, data: { proofOfAddressPath: proofPath(business.id) } });
            if (change === 'rejected-proof') await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: { proofOfAddress: { status: 'REJECTED' } } } });
            if (change === 'unknown-proof') await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: { proofOfAddress: { status: 'UNKNOWN' } } } });
            if (change === 'malformed-proof') await db.dealerKyc.update({ where: { id: kyc.id }, data: { documentStatuses: 'invalid-container' } });
            if (change === 'deleted-owner') await db.user.update({ where: { id: owner.id }, data: { deletedAt: new Date() } });
            if (change === 'deleted-business') await db.dealerProfile.update({ where: { id: business.id }, data: { deletedAt: new Date() } });
            expect((await service.resolveApprovedBases([business.id])).size).toBe(0);
        });
    it('honours a supplied transaction snapshot and leaves core KYC eligibility independent', async () => {
        const submission = await submit(); await approve(submission);
        await db.dealerKyc.update({ where: { id: kyc.id }, data: { status: 'REJECTED' } });
        // Core KYC is an independent gate; this method resolves only operating-base evidence.
        expect((await service.resolveApprovedBases([business.id])).has(business.id)).toBe(true);
        await expect(db.$transaction(async tx => {
            await tx.dealerProfile.update({ where: { id: business.id }, data: { businessAddress: 'Transaction change B19 1ES' } });
            expect((await service.resolveApprovedBases([business.id], tx)).size).toBe(0);
            expect((await service.resolveApprovedBases([business.id])).has(business.id)).toBe(true);
            throw Error('Synthetic rollback');
        })).rejects.toThrow('Synthetic rollback');
        expect((await service.resolveApprovedBases([business.id])).has(business.id)).toBe(true);
    });
    it('serializes withdrawal behind a caller-held admission lock and excludes it after commit', async () => {
        const submission = await submit(); await approve(submission);
        let release!: () => void, locked!: () => void;
        const ready = new Promise<void>(resolveReady => { locked = resolveReady; });
        const hold = new Promise<void>(resolveHold => { release = resolveHold; });
        const reading = db.$transaction(async tx => {
            await tx.$queryRaw(Prisma.sql`SELECT id FROM dealer_profiles WHERE id = ${business.id} FOR SHARE`);
            const first = await service.resolveApprovedBases([business.id], tx);
            locked(); await hold;
            expect((await service.resolveApprovedBases([business.id], tx)).get(business.id)).toEqual(first.get(business.id));
            return first;
        }, { timeout: 10000 });
        await ready;
        const withdrawing = withdraw(submission);
        try {
            let waiting = false;
            for (let attempt = 0; attempt < 200 && !waiting; attempt++) {
                const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT pid FROM pg_stat_activity
                    WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'
                    AND query LIKE '%dealer_profiles%FOR UPDATE%'`);
                waiting = rows.length > 0;
                if (!waiting) await new Promise(resolveWait => setTimeout(resolveWait, 10));
            }
            expect(waiting).toBe(true);
        } finally { release(); }
        expect((await reading).get(business.id)?.revision).toBe(submission.revision);
        expect((await withdrawing).submission.status).toBe('WITHDRAWN');
        expect((await service.resolveApprovedBases([business.id])).size).toBe(0);
    }, 15000);

    it('serializes a KYC edit behind review and makes the approved result stale when the edit commits', async () => {
        const submission = await submit();
        let release!: () => void, locked!: () => void;
        const ready = new Promise<void>(resolveReady => { locked = resolveReady; });
        const hold = new Promise<void>(resolveHold => { release = resolveHold; });
        const original = (service as any).lockedContext.bind(service);
        const lock = jest.spyOn(service as any, 'lockedContext').mockImplementation(async (...args: any[]) => {
            const context = await original(...args); locked(); await hold; return context;
        });
        const reviewing = approve(submission);
        await ready;
        const changing = db.$executeRaw(Prisma.sql`UPDATE dealer_kycs SET "tradingAddress" = 'Changed premises B19 1ES' WHERE id = ${kyc.id}`);
        // Prisma operations are lazy; attach handlers so PostgreSQL actually starts the update.
        const changeResult = changing.then(value => value);
        try {
            let waiting = false;
            for (let attempt = 0; attempt < 200 && !waiting; attempt++) {
                const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT pid FROM pg_stat_activity
                    WHERE datname = current_database() AND pid <> pg_backend_pid()
                    AND wait_event_type = 'Lock' AND query LIKE '%UPDATE dealer_kycs%'`);
                waiting = rows.length > 0;
                if (!waiting) await new Promise(resolveWait => setTimeout(resolveWait, 10));
            }
            expect(waiting).toBe(true);
        } finally { release(); }
        try {
            expect((await reviewing).status).toBe('APPROVED');
            await changeResult;
        } finally { lock.mockRestore(); }
        expect((await own(() => service.get(owner.id, capability.id))).submissions[0].status).toBe('STALE');
    }, 15000);
});
