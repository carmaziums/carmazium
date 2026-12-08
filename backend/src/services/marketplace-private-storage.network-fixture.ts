import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { PartnerAgreementService } from '../partner-agreement/partner-agreement.service';
import { ServicesController } from './services.controller';
import { ServicesService } from './services.service';
import { ServiceOperationsController } from './service-operations.controller';
import { ServiceOperationsService, TRADEXCHANGE_DOCUMENT_BUCKET } from './service-operations.service';
import { TradeTeamService } from './trade-team.service';

const session = require('express-session');
const signature = require('cookie-signature');
const request = require('supertest');

/** Opt-in network acceptance helper. Never used by the runtime application.
 * Database is disposable; external storage is restricted to this test's job paths.
 * Real bearer logins are optional; staff sessions are seeded fixtures. No browser UI.
 */
async function runPrivateCompletionStorage(db: PrismaService, f: any, owner: string, customer: string) {
    if (process.env.TRADE_STORAGE_NETWORK_TEST !== '1'
        || process.env.SUPABASE_URL !== 'https://bwtnzmevjlowwronylxm.supabase.co'
        || !process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa'))
        throw new Error('Explicit private-storage network test and disposable database required');
    const key = process.env.SUPABASE_SERVICE_KEY;
    if (!key) throw new Error('Private storage server credential required');
    const storage = createClient(process.env.SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: bucket, error: bucketError } = await storage.storage.getBucket(TRADEXCHANGE_DOCUMENT_BUCKET);
    if (bucketError || !bucket || bucket.public || Number(bucket.file_size_limit) !== 10 * 1024 * 1024)
        throw new Error('Expected existing private 10MB bucket');
    const files = storage.storage.from(TRADEXCHANGE_DOCUMENT_BUCKET);
    // Existing team schema, in disposable PostgreSQL only.
    const sql = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260913_trade_exchange_team_roles.sql'), 'utf8');
    for (let statement of sql.split(';')) {
        statement = statement.replace(/--[^\n]*/g, '').trim();
        if (statement && !/^(BEGIN|COMMIT|REVOKE)\b/i.test(statement)) await db.$executeRawUnsafe(statement);
    }
    await db.$executeRawUnsafe('ALTER TABLE trade_service_team_permissions ADD COLUMN IF NOT EXISTS "staffUserId" text, ADD COLUMN IF NOT EXISTS "canView" boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS "canChat" boolean NOT NULL DEFAULT false');
    // Replay the already-existing private evidence columns/constraints, omitted by the older minimal fixture.
    const verificationSql = readFileSync(resolve(__dirname, '../../prisma/manual-migrations/20260919_tradexchange_provider_verification.sql'), 'utf8');
    for (const statement of verificationSql.split(';')) {
        const clean = statement.replace(/--[^\n]*/g, '').trim();
        if (/^alter table public\.service_case_entries\s/i.test(clean)) await db.$executeRawUnsafe(clean);
    }
    const dealer = await db.dealerProfile.findUniqueOrThrow({ where: { userId: owner } });
    const staff = await db.user.create({ data: { email: 'storage-staff-' + randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'DEALER', isEmailVerified: true } });
    const stranger = await db.user.create({ data: { email: 'storage-stranger-' + randomUUID() + '@invalid.example', passwordHash: 'synthetic', role: 'BUYER', isEmailVerified: true } });
    await db.dealerStaff.create({ data: { userId: staff.id, dealerProfileId: dealer.id, role: 'SALES_AGENT', isActive: true } });
    await db.$executeRaw(Prisma.sql`INSERT INTO trade_service_team_permissions
        (id, "dealerProfileId", email, "staffUserId", "deliveryEnabled", "inspectionEnabled", "canView", "canComplete")
        VALUES (${randomUUID()}, ${dealer.id}, ${staff.email}, ${staff.id}, true, true, true, false)`);
    const notifications = { create: async () => ({}) };
    const team = new TradeTeamService(db, notifications as any);
    const operations = new ServiceOperationsService(db, f.services, notifications as any);
    const auth = new AuthService(db, {} as any);
    const module = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 1000 }])],
        controllers: [ServicesController, ServiceOperationsController],
        providers: [
            { provide: PrismaService, useValue: db }, { provide: AuthService, useValue: auth },
            { provide: ServicesService, useValue: f.services }, { provide: ServiceOperationsService, useValue: operations },
            { provide: TradeTeamService, useValue: team },
            // No new-activity/partner-agreement endpoint is invoked by this fixture.
            { provide: PartnerAgreementService, useValue: { assertAccepted: () => { throw new Error('Unexpected new-activity route'); } } },
        ],
    }).compile();
    const app = module.createNestApplication({ logger: false });
    const store = new session.MemoryStore(), secret = randomUUID() + randomUUID();
    app.use(session({ secret, store, name: 'sid', resave: false, saveUninitialized: false, cookie: { httpOnly: true, maxAge: 600000 } }));
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    const cookie = async (userId: string) => {
        const id = randomUUID();
        await new Promise<void>((yes, no) => store.set(id, { cookie: { maxAge: 600000 }, userId }, (e: any) => e ? no(e) : yes()));
        return 'sid=' + encodeURIComponent('s:' + signature.sign(id, secret));
    };
    const [providerCookie, customerCookie, staffCookie, strangerCookie] = await Promise.all([owner, customer, staff.id, stranger.id].map(cookie));
    const headersFor = (cookieValue: string): Record<string, string> => {
        const token = cookieValue === providerCookie ? process.env.TRADE_STORAGE_PROVIDER_TOKEN
            : cookieValue === customerCookie ? process.env.TRADE_STORAGE_CUSTOMER_TOKEN : undefined;
        return token ? { Authorization: 'Bearer ' + token } : { Cookie: cookieValue };
    };
    const jobId = f.b.jobId, evidenceUrl = '/services/operations/jobs/' + jobId + '/completion-evidence';
    const serviceUrl = '/services/jobs/' + jobId;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGNQTF37H4QZ/kMBAFxSDF104YHXAAAAAElFTkSuQmCC', 'base64');
    // A valid, readable one-page PDF, not just a matching file signature.
    const page = 'BT /F1 18 Tf 50 780 Td (SYNTHETIC QA REPORT) Tj 0 -32 Td /F1 11 Tf (Private storage test. No real vehicle or personal data.) Tj ET';
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Length ' + Buffer.byteLength(page) + ' >>\nstream\n' + page + '\nendstream',
    ];
    let document = '%PDF-1.4\n'; const offsets = [0];
    objects.forEach((value, index) => { offsets.push(Buffer.byteLength(document)); document += (index + 1) + ' 0 obj\n' + value + '\nendobj\n'; });
    const xref = Buffer.byteLength(document);
    document += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('');
    document += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    const pdf = Buffer.from(document);
    const uploadedPaths: string[] = [], results: Record<string, unknown> = {};
    const multipart = (cookieValue: string, bytes = png, filename = 'synthetic-qa.png', contentType = 'image/png') =>
        request(app.getHttpServer()).post(evidenceUrl).set(headersFor(cookieValue)).field('label', 'Synthetic QA evidence').attach('file', bytes, { filename, contentType });
    const read = (cookieValue: string) => request(app.getHttpServer()).get(evidenceUrl).set(headersFor(cookieValue));
    let cleanupPassed = false;
    try {
        await request(app.getHttpServer()).get(evidenceUrl).expect(401);
        await request(app.getHttpServer()).get(evidenceUrl).set('Cookie', providerCookie + 'tampered').expect(401);
        await request(app.getHttpServer()).get(evidenceUrl).set('Authorization', 'Bearer invalid').expect(401);
        await read(strangerCookie).expect(403);
        await multipart(customerCookie).expect(403);
        await multipart(staffCookie).expect(403);
        await multipart(providerCookie, Buffer.from('spoofed'), 'spoofed.png').expect(400);
        await multipart(providerCookie, Buffer.alloc(10 * 1024 * 1024 + 1), 'too-large.png').expect(413);
        results.accessAndValidation = { anonymous: 401, invalidSession: 401, stranger: 403, customerUpload: 403, staffWithoutCompletion: 403, spoofedFile: 400, oversized: 413 };
        const first = await multipart(providerCookie).expect(201);
        expect(first.headers['cache-control']).toBe('private, no-store');
        expect(first.body.data.storagePath).toBeUndefined();
        const photoId = first.body.data.id;
        await db.$executeRaw(Prisma.sql`UPDATE trade_service_team_permissions SET "canComplete" = true WHERE "staffUserId" = ${staff.id}`);
        const second = await multipart(staffCookie, pdf, 'synthetic-qa.pdf', 'application/pdf').expect(201);
        const reportId = second.body.data.id;
        const rows = await db.$queryRaw<any[]>(Prisma.sql`SELECT id, "storagePath", "submittedById" FROM service_case_entries WHERE scope = 'COMPLETION' AND "entityId" = ${jobId}`);
        expect(rows).toHaveLength(2);
        for (const row of rows) {
            expect(row.storagePath).toMatch(new RegExp('^completion/' + jobId + '/(' + owner + '|' + staff.id + ')/[a-f0-9-]+\\.(png|pdf)$'));
            uploadedPaths.push(row.storagePath);
        }
        expect(rows.find(r => r.id === reportId).submittedById).toBe(staff.id);
        const preview = await read(customerCookie).expect(200);
        expect(preview.headers['cache-control']).toBe('private, no-store');
        expect(preview.body.data.entries).toHaveLength(2);
        const downloads: any[] = [];
        for (const entry of preview.body.data.entries) {
            expect(entry.storagePath).toBeUndefined(); expect(entry.submittedByEmail).toBeUndefined();
            const url = new URL(entry.url);
            expect(url.origin).toBe(process.env.SUPABASE_URL);
            const token = url.searchParams.get('token')!;
            const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
            expect(claims.exp - claims.iat).toBe(600);
            const downloaded = await fetch(entry.url);
            expect(downloaded.status).toBe(200);
            const bytes = Buffer.from(await downloaded.arrayBuffer());
            expect(bytes.equals(entry.id === photoId ? png : pdf)).toBe(true);
            const rawPath = rows.find(r => r.id === entry.id).storagePath;
            const publicResult = await fetch(process.env.SUPABASE_URL + '/storage/v1/object/public/' + TRADEXCHANGE_DOCUMENT_BUCKET + '/' + rawPath);
            expect(publicResult.ok).toBe(false);
            const unsignedResult = await fetch(process.env.SUPABASE_URL + '/storage/v1/object/' + TRADEXCHANGE_DOCUMENT_BUCKET + '/' + rawPath);
            expect(unsignedResult.ok).toBe(false);
            url.searchParams.set('token', 'invalid-signature');
            expect((await fetch(url)).ok).toBe(false);
            downloads.push({ kind: entry.kind, signedStatus: 200, publicStatus: publicResult.status, unsignedStatus: unsignedResult.status, signatureTamperRejected: true, validitySeconds: 600, sha256: createHash('sha256').update(bytes).digest('hex') });
        }
        const shortPreview = await files.createSignedUrl(rows[0].storagePath, 1);
        expect(shortPreview.error).toBeNull();
        await new Promise(resolve => setTimeout(resolve, 2200));
        const expiredPreview = await fetch(shortPreview.data!.signedUrl);
        expect(expiredPreview.ok).toBe(false);
        results.expiredSignedPreviewStatus = expiredPreview.status;
        results.privateDownloads = downloads;
        await request(app.getHttpServer()).post(serviceUrl + '/completion-code').set(headersFor(providerCookie)).expect(404);
        const codeReply = await request(app.getHttpServer()).post(serviceUrl + '/completion-code').set(headersFor(customerCookie)).expect(201);
        expect(codeReply.headers['cache-control']).toBe('private, no-store');
        const code = codeReply.body.data.code;
        const input = { ...(f.category === 'inspection' ? { inspectionOutcome: 'FAULTS_FOUND', inspectionSummary: 'Synthetic brake fault for QA; not a vehicle report.' } : {}), completionCode: code, completionSummary: 'Synthetic private-storage QA only. No real vehicle or payment.', completionEvidenceIds: [photoId, reportId] };
        if (f.category === 'inspection') {
            await request(app.getHttpServer()).post(serviceUrl + '/complete').set('Cookie', staffCookie)
                .send({ ...input, inspectionOutcome: undefined, inspectionSummary: undefined }).expect(400);
            await request(app.getHttpServer()).post(serviceUrl + '/complete').set('Cookie', staffCookie)
                .send({ ...input, inspectionSummary: '' }).expect(400);
            results.inspection = { missingOutcomeRejected: true, missingFaultSummaryRejected: true, recordedOutcome: 'FAULTS_FOUND' };
        }
        const wrong = code === '11111111' ? '22222222' : '11111111';
        await request(app.getHttpServer()).post(serviceUrl + '/complete').set('Cookie', staffCookie).send({ ...input, completionCode: wrong }).expect(409).expect((r: any) => expect(r.body.message).toContain('incorrect'));
        const complete = await request(app.getHttpServer()).post(serviceUrl + '/complete').set('Cookie', staffCookie).send(input).expect(201);
        expect(complete.body.data.success).toBe(true);
        await request(app.getHttpServer()).post(serviceUrl + '/complete').set('Cookie', staffCookie).send(input).expect(400);
        await multipart(providerCookie).expect(400);
        const proof = await read(customerCookie).expect(200);
        expect(proof.body.data.proof.evidenceIds).toEqual([photoId, reportId]);
        const [challenge] = await db.$queryRaw<any[]>(Prisma.sql`SELECT hash, attempts, "consumedAt" FROM marketplace_completion_challenges WHERE "jobId" = ${jobId}`);
        expect(challenge.hash).not.toContain(code); expect(challenge.attempts).toBe(1); expect(challenge.consumedAt).not.toBeNull();
        const [record] = await db.$queryRaw<any[]>(Prisma.sql`SELECT * FROM marketplace_completion_proofs WHERE "jobId" = ${jobId}`);
        expect(record.actorUserId).toBe(staff.id);
        await expect(db.$executeRaw(Prisma.sql`UPDATE service_case_entries SET label = 'changed' WHERE id = ${photoId}`)).rejects.toThrow('immutable');
        const payment = await db.servicePayment.findUniqueOrThrow({ where: { jobId } });
        expect(payment.status).toBe('PAID'); expect(payment.stripeTransferId).toBeNull();
        const job = await db.serviceJob.findUniqueOrThrow({ where: { id: jobId } });
        if (f.category === 'inspection') expect(job.inspectionOutcome).toBe('FAULTS_FOUND');
        expect(job.status).toBe('COMPLETED'); expect(job.confirmedAt).toBeNull();
        results.completion = { staffActorRecorded: true, wrongCodeCount: 1, codeConsumed: true, duplicateRejected: true, lateUploadRejected: true, immutableEvidence: true, customerConfirmationPending: true, transferCreated: false };
    } finally {
        try {
        // Include only our unique job folder, including a successful upload preceding an assertion failure.
        for (const actor of [owner, staff.id]) {
            const prefix = 'completion/' + jobId + '/' + actor;
            const { data, error } = await files.list(prefix);
            if (error) throw new Error('QA cleanup inventory failed');
            for (const item of data || []) if (item.id) uploadedPaths.push(prefix + '/' + item.name);
        }
        const owned = [...new Set(uploadedPaths)];
        for (const path of owned) if (!path.startsWith('completion/' + jobId + '/')) throw new Error('Unowned storage path');
        if (owned.length) {
            const { error } = await files.remove(owned);
            if (error) throw new Error('QA file cleanup failed');
        }
        for (const actor of [owner, staff.id]) {
            const { data, error } = await files.list('completion/' + jobId + '/' + actor);
            if (error || data?.some(item => item.id)) throw new Error('QA cleanup verification failed');
        }
        cleanupPassed = true;
        } finally { await app.close(); }
    }
    const evidence = { verifiedAt: new Date().toISOString(), test: 'real private Supabase storage with authenticated local HTTP completion',
        authentication: process.env.TRADE_STORAGE_PROVIDER_TOKEN ? 'Actual authorised provider/customer Supabase bearer logins; synthetic signed-cookie staff and stranger sessions' : 'Seeded signed-cookie fixtures for all actors',
        category: f.category ?? 'delivery', project: 'bwtnzmevjlowwronylxm', bucket: TRADEXCHANGE_DOCUMENT_BUCKET, bucketPublic: false, jobId, results, cleanupPassed,
        limits: ['Disposable local account projections and synthetic staff; no browser UI in this test. Authentication mode is recorded separately.', 'Real private storage upload/sign/download/delete. Local database only; no production booking/schema writes.', 'Synthetic route, eligibility, price and paid state. No Stripe traffic or money movement.', 'PNG photo and synthetic PDF attachment; no real vehicle inspection. Browser/native UI and physical-device acceptance remain open.'] };
    if (process.env.TRADE_STORAGE_EVIDENCE_PATH) writeFileSync(f.category ? process.env.TRADE_STORAGE_EVIDENCE_PATH.replace(/\.json$/, '-' + f.category + '.json') : process.env.TRADE_STORAGE_EVIDENCE_PATH, JSON.stringify(evidence, null, 2) + '\n');
    return evidence;
}


/** Real login tokens, when supplied, use the application's existing email fallback
 * to project authorised test identities onto ONLY this disposable fixture's users.
 * Remote users/profiles are never changed. All local email substitutions are restored.
 */
export async function verifyPrivateCompletionStorage(db: PrismaService, f: any, owner: string, customer: string) {
    const tokens = [process.env.TRADE_STORAGE_PROVIDER_TOKEN, process.env.TRADE_STORAGE_CUSTOMER_TOKEN];
    if (!tokens.some(Boolean)) return runPrivateCompletionStorage(db, f, owner, customer);
    if (tokens.some(t => !t) || process.env.TRADE_STORAGE_NETWORK_TEST !== '1'
        || process.env.SUPABASE_URL !== 'https://bwtnzmevjlowwronylxm.supabase.co'
        || !process.env.DATABASE_URL?.includes('@127.0.0.1:5432/carmazium_damage_qa'))
        throw new Error('Explicit authenticated disposable storage fixture required');
    const authClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const restored: { id: string; email: string; isEmailVerified: boolean }[] = [];
    try {
        for (const [index, id] of [owner, customer].entries()) {
            const { data, error } = await authClient.auth.getUser(tokens[index]);
            if (error || !data.user?.email || !data.user.email_confirmed_at) throw new Error('Test account authentication failed');
            const local = await db.user.findUniqueOrThrow({ where: { id } });
            if (!/^draft-(owner|outsider)-.*@invalid.example$/.test(local.email)) throw new Error('Refusing to alter a non-synthetic fixture');
            const email = data.user.email.toLowerCase().trim();
            if (await db.user.findFirst({ where: { OR: [{ id: data.user.id }, { email }] } }))
                throw new Error('Existing local identity must be preserved; use a clean disposable database');
            restored.push({ id, email: local.email, isEmailVerified: local.isEmailVerified });
            await db.user.update({ where: { id }, data: { email, isEmailVerified: true } });
        }
        return await runPrivateCompletionStorage(db, f, owner, customer);
    } finally {
        for (const row of restored) await db.user.update({ where: { id: row.id }, data: { email: row.email, isEmailVerified: row.isEmailVerified } });
    }
}
