import { refundWriteDeadline } from '../payments/sandbox-customer-refund';
import { refundExecutionEnabled, refundHistory } from '../payments/service-payment-fee-accounting';
import { CUSTOMER_CHARGE_POLICY } from './marketplace-customer-charge';
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    Logger,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { CapabilityStatus, Prisma, ServiceJobStatus, ServicePaymentStatus, ServiceType } from '@prisma/client';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { ServiceCustomerPermissionsService } from './service-customer-permissions.service';
import { PrismaService } from '../prisma/prisma.service';
import { capabilityEvidenceVersion } from './capability-evidence-version';
import { ServicesService } from './services.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
    APPROVABLE_EVIDENCE_STATUSES,
    CapabilityEvidenceStatus,
    CapabilityEvidenceType,
    capabilityEvidenceRequirement,
    capabilityEvidenceDateError,
    getCapabilityVerificationSummary,
    pendingVerificationStatus,
} from './capability-verification';

export type ServiceCaseScope = 'CAPABILITY' | 'DISPUTE' | 'COMPLETION';
export type ServiceCaseEntryKind = 'DOCUMENT' | 'PHOTO' | 'NOTE' | 'RESOLUTION';

export interface ServiceCaseEntryInput {
    kind?: ServiceCaseEntryKind;
    label?: string;
    note?: string;
}

export interface CapabilityEvidenceUploadInput {
    evidenceType: CapabilityEvidenceType;
    label?: string;
    issuer?: string;
    reference?: string;
    validFrom?: string;
    expiresAt?: string;
}

export interface CapabilityEvidenceReviewInput {
    expectedVersion: string;
    status: Extract<CapabilityEvidenceStatus, 'APPROVED' | 'REJECTED'>;
    reviewNote?: string;
    expiresAt?: string;
}

export interface AdminProviderDetailsUpdateInput {
    businessName: string;
    phone?: string;
    serviceArea?: string;
}

export interface AdminCapabilityEvidenceMetadataInput extends CapabilityEvidenceUploadInput {}

export const TRADEXCHANGE_DOCUMENT_BUCKET = 'tradexchange-documents';
export const TRADEXCHANGE_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const TRADEXCHANGE_DOCUMENT_MIME_TYPES = [
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
] as const;

type TradeXchangeDocumentMime = typeof TRADEXCHANGE_DOCUMENT_MIME_TYPES[number];

export function hasExpectedTradeXchangeDocumentSignature(
    bytes: Uint8Array,
    mime: TradeXchangeDocumentMime,
): boolean {
    if (mime === 'application/pdf') {
        return bytes.length >= 5 &&
            String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';
    }
    if (mime === 'image/jpeg') {
        return bytes.length >= 3 &&
            bytes[0] === 0xff &&
            bytes[1] === 0xd8 &&
            bytes[2] === 0xff;
    }
    if (mime === 'image/png') {
        const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
        return bytes.length >= signature.length &&
            signature.every((value, index) => bytes[index] === value);
    }
    if (mime === 'image/webp') {
        return bytes.length >= 12 &&
            String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
            String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
    }
    return false;
}

@Injectable()
export class ServiceOperationsService {
    private readonly logger = new Logger(ServiceOperationsService.name);
    private readonly supabase: SupabaseClient | null;

    constructor(
        private readonly prisma: PrismaService,
        private readonly services: ServicesService,
        private readonly notifications: NotificationsService,
        private readonly config: ConfigService = new ConfigService(),
    ) {
        const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
        const serviceKey = process.env.SUPABASE_SERVICE_KEY;
        if (!url || !serviceKey) {
            this.logger.error('Private TradeXchange documents require SUPABASE_URL and SUPABASE_SERVICE_KEY.');
            this.supabase = null;
            return;
        }
        this.supabase = createClient(url, serviceKey, {
            auth: { persistSession: false, autoRefreshToken: false },
        });
    }

    private cleanText(value: unknown, max = 1000): string | null {
        if (typeof value !== 'string') return null;
        const text = value.trim();
        return text ? text.slice(0, max) : null;
    }

    private parseOptionalDate(value: unknown, field: string): Date | null {
        if (value === undefined || value === null || value === '') return null;
        if (typeof value !== 'string') throw new BadRequestException(`${field} must be a date.`);
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) throw new BadRequestException(`${field} is invalid.`);
        return date;
    }

    private storageClient(): SupabaseClient {
        if (!this.supabase) {
            throw new ServiceUnavailableException('Private TradeXchange document storage is not configured.');
        }
        return this.supabase;
    }

    private extensionForMime(mime: TradeXchangeDocumentMime): string {
        if (mime === 'application/pdf') return 'pdf';
        if (mime === 'image/png') return 'png';
        if (mime === 'image/webp') return 'webp';
        return 'jpg';
    }

    private validateDocumentFile(file: any): TradeXchangeDocumentMime {
        const name = typeof file?.originalname === 'string' ? file.originalname.trim() : '';
        const mime = typeof file?.mimetype === 'string' ? file.mimetype.toLowerCase() : '';
        const size = Number(file?.size || 0);
        const buffer: Buffer | undefined = file?.buffer;

        if (!name || name.length > 255) {
            throw new BadRequestException('Document name is invalid.');
        }
        if (!TRADEXCHANGE_DOCUMENT_MIME_TYPES.includes(mime as TradeXchangeDocumentMime)) {
            throw new BadRequestException('Only PDF, JPEG, PNG and WebP documents are allowed.');
        }
        if (!Number.isInteger(size) || size < 1 || size > TRADEXCHANGE_DOCUMENT_MAX_BYTES) {
            throw new BadRequestException('Documents must be 10 MB or smaller.');
        }
        if (!buffer || buffer.length !== size) {
            throw new BadRequestException('Uploaded document data is incomplete.');
        }

        const allowedMime = mime as TradeXchangeDocumentMime;
        const expectedExtension = this.extensionForMime(allowedMime);
        const suppliedExtension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
        const extensionMatches = allowedMime === 'image/jpeg'
            ? suppliedExtension === 'jpg' || suppliedExtension === 'jpeg'
            : suppliedExtension === expectedExtension;
        if (!extensionMatches) {
            throw new BadRequestException('Document extension does not match its file type.');
        }

        if (!hasExpectedTradeXchangeDocumentSignature(
            new Uint8Array(buffer.subarray(0, 16)),
            allowedMime,
        )) {
            throw new BadRequestException('Uploaded file content does not match its declared type.');
        }
        return allowedMime;
    }

    private async signStoragePath(path: string): Promise<string | null> {
        const { data, error } = await this.storageClient()
            .storage
            .from(TRADEXCHANGE_DOCUMENT_BUCKET)
            .createSignedUrl(path, 10 * 60);
        if (error || !data?.signedUrl) {
            this.logger.warn(`Could not sign private TradeXchange document ${path}: ${error?.message || 'missing URL'}`);
            return null;
        }
        return data.signedUrl;
    }

    private async hydrateEntry(entry: any) {
        const { storagePath, ...safeEntry } = entry;
        return {
            ...safeEntry,
            ...(entry.scope === 'CAPABILITY' && entry.evidenceType ? { evidenceVersion: capabilityEvidenceVersion(entry) } : {}),
            url: storagePath ? await this.signStoragePath(storagePath) : null,
        };
    }

    private async listEntries(scope: ServiceCaseScope, entityId: string) {
        const rows = await this.prisma.$queryRaw<any[]>(Prisma.sql`
            SELECT
                e."id", e."scope", e."entityId", e."submittedById", e."kind",
                e."label", e."storagePath", e."note", e."createdAt",
                e."evidenceType", e."evidenceStatus", e."evidenceIssuer",
                e."evidenceReference", e."evidenceValidFrom", e."evidenceExpiresAt",
                e."evidenceReviewedAt", e."evidenceReviewedById", e."evidenceReviewNote",
                u."firstName" AS "submittedByFirstName",
                u."lastName" AS "submittedByLastName",
                u."email" AS "submittedByEmail",
                u."role"::text AS "submittedByRole",
                reviewer."firstName" AS "evidenceReviewedByFirstName",
                reviewer."lastName" AS "evidenceReviewedByLastName"
            FROM "service_case_entries" e
            LEFT JOIN "users" u ON u."id" = e."submittedById"
            LEFT JOIN "users" reviewer ON reviewer."id" = e."evidenceReviewedById"
            WHERE e."scope" = ${scope} AND e."entityId" = ${entityId}
            ORDER BY e."createdAt" ASC
        `);
        return Promise.all(rows.map((entry) => this.hydrateEntry(entry)));
    }

    private async listCapabilityEvidence(capabilityId: string) {
        const entries = await this.listEntries('CAPABILITY', capabilityId);
        return entries.filter((entry) => entry.kind === 'DOCUMENT' || entry.kind === 'PHOTO');
    }

    private async addCapabilityAuditNote(
        adminId: string,
        capabilityId: string,
        note: string,
    ) {
        return this.insertEntry(
            'CAPABILITY',
            capabilityId,
            adminId,
            { kind: 'NOTE', note },
            ['NOTE'],
        );
    }

    private async insertEntry(
        scope: ServiceCaseScope,
        entityId: string,
        submittedById: string,
        input: ServiceCaseEntryInput,
        allowedKinds: readonly ServiceCaseEntryKind[],
        storagePath: string | null = null,
        evidence?: {
            type: CapabilityEvidenceType;
            status: CapabilityEvidenceStatus;
            issuer: string | null;
            reference: string | null;
            validFrom: Date | null;
            expiresAt: Date | null;
        },
        client: Pick<Prisma.TransactionClient, '$queryRaw'> = this.prisma,
    ) {
        const rawInput = input as ServiceCaseEntryInput & { url?: unknown; storagePath?: unknown };
        if (rawInput.url != null || rawInput.storagePath != null) {
            throw new BadRequestException('External attachment URLs and client-supplied storage paths are not accepted.');
        }

        const kind = (input.kind ?? 'DOCUMENT') as ServiceCaseEntryKind;
        if (!allowedKinds.includes(kind)) throw new BadRequestException('Unsupported case entry type.');

        const label = this.cleanText(input.label, 160);
        // Production service_case_entries_content_check was created before
        // private storagePath-backed uploads. It still requires a nonblank
        // note or public URL, even though a private file has storagePath and
        // must NOT have a public URL. Supply non-sensitive internal metadata
        // for private file entries until that schema check can be amended via
        // a separately reviewed database migration.
        const note = this.cleanText(input.note, 4000)
            ?? (storagePath ? 'Private file attachment' : null);
        if (!storagePath && !note) throw new BadRequestException('Add a file or a note.');
        if ((kind === 'DOCUMENT' || kind === 'PHOTO') && !storagePath) {
            throw new BadRequestException('This entry requires an uploaded file.');
        }

        const rows = await client.$queryRaw<any[]>(Prisma.sql`
            INSERT INTO "service_case_entries" (
                "id", "scope", "entityId", "submittedById", "kind", "label",
                "storagePath", "url", "note",
                "evidenceType", "evidenceStatus", "evidenceIssuer", "evidenceReference",
                "evidenceValidFrom", "evidenceExpiresAt", "createdAt"
            ) VALUES (
                gen_random_uuid()::text, ${scope}, ${entityId}, ${submittedById}, ${kind}, ${label},
                ${storagePath}, NULL, ${note},
                ${evidence?.type ?? null}, ${evidence?.status ?? null},
                ${evidence?.issuer ?? null}, ${evidence?.reference ?? null},
                ${evidence?.validFrom ?? null}, ${evidence?.expiresAt ?? null}, CURRENT_TIMESTAMP
            )
            RETURNING *
        `);
        return rows[0];
    }

    private async uploadDocument(
        scope: ServiceCaseScope,
        entityId: string,
        submittedById: string,
        file: any,
        label?: string,
        evidence?: {
            type: CapabilityEvidenceType;
            status: CapabilityEvidenceStatus;
            issuer: string | null;
            reference: string | null;
            validFrom: Date | null;
            expiresAt: Date | null;
        },
        persist?: (input: ServiceCaseEntryInput, kind: ServiceCaseEntryKind, path: string) => Promise<any>,
    ) {
        const mime = this.validateDocumentFile(file);
        const kind: ServiceCaseEntryKind = mime === 'application/pdf' ? 'DOCUMENT' : 'PHOTO';
        const scopeFolder = scope === 'CAPABILITY' ? 'capabilities' : scope === 'COMPLETION' ? 'completion' : 'disputes';
        const path = `${scopeFolder}/${entityId}/${submittedById}/${randomUUID()}.${this.extensionForMime(mime)}`;
        const bucket = this.storageClient().storage.from(TRADEXCHANGE_DOCUMENT_BUCKET);

        const { error } = await bucket.upload(path, file.buffer, {
            contentType: mime,
            cacheControl: '0',
            upsert: false,
        });
        if (error) {
            this.logger.error(`Could not upload private TradeXchange document for ${submittedById}: ${error.message}`);
            throw new ServiceUnavailableException('Could not store the document securely.');
        }

        try {
            const entry = persist ? await persist({ kind, label: this.cleanText(label, 160) || file.originalname }, kind, path) : await this.insertEntry(
                scope,
                entityId,
                submittedById,
                { kind, label: this.cleanText(label, 160) || file.originalname },
                [kind],
                path,
                evidence,
            );
            return this.hydrateEntry(entry);
        } catch (error) {
            await bucket.remove([path]).catch(() => undefined);
            throw error;
        }
    }

    private async deleteStoredEntry(
        scope: ServiceCaseScope,
        entityId: string,
        entryId: string,
        submittedById?: string,
    ) {
        const rows = await this.prisma.$queryRaw<any[]>(Prisma.sql`
            SELECT "id", "storagePath", "submittedById", "kind", "evidenceStatus"
            FROM "service_case_entries"
            WHERE "id" = ${entryId}
              AND "scope" = ${scope}
              AND "entityId" = ${entityId}
            LIMIT 1
        `);
        const entry = rows[0];
        if (!entry) throw new NotFoundException('Document entry not found.');
        if (submittedById && entry.submittedById !== submittedById) {
            throw new ForbiddenException('You can only remove documents uploaded by your account.');
        }
        if (scope === 'CAPABILITY' && submittedById && entry.evidenceStatus && entry.evidenceStatus !== 'PENDING') {
            throw new BadRequestException('Reviewed verification evidence is retained for audit and cannot be deleted by the provider.');
        }
        if (!entry.storagePath || (entry.kind !== 'DOCUMENT' && entry.kind !== 'PHOTO')) {
            throw new BadRequestException('Only stored document entries can be removed.');
        }

        const { error } = await this.storageClient()
            .storage
            .from(TRADEXCHANGE_DOCUMENT_BUCKET)
            .remove([entry.storagePath]);
        if (error) {
            this.logger.error(`Could not remove private TradeXchange document ${entry.storagePath}: ${error.message}`);
            throw new ServiceUnavailableException('Could not remove the stored document.');
        }

        await this.prisma.$executeRaw(Prisma.sql`
            DELETE FROM "service_case_entries"
            WHERE "id" = ${entryId} AND "scope" = ${scope} AND "entityId" = ${entityId}
        `);
        return { deleted: true };
    }

    private async ownedCapability(userId: string, capabilityId: string) {
        const capability = await this.prisma.contractorCapability.findUnique({
            where: { id: capabilityId },
            include: { contractor: { select: { userId: true } } },
        });
        if (!capability) throw new NotFoundException('Provider application not found.');
        if (capability.contractor.userId !== userId) {
            throw new ForbiddenException('This provider application does not belong to your account.');
        }
        if (capability.serviceType === ServiceType.WARRANTY || capability.serviceType === ServiceType.FINANCE) {
            throw new ForbiddenException("Finance and warranty verification is managed by CarMazium admin. Contact our team directly.");
        }
        return capability;
    }

    async providerCapabilityEntries(userId: string, capabilityId: string) {
        await this.ownedCapability(userId, capabilityId);
        return this.listCapabilityEvidence(capabilityId);
    }

    async declareProviderBusiness(userId: string, capabilityId: string, input: Record<string, unknown>) {
        const capability = await this.ownedCapability(userId, capabilityId);
        if (capability.status === CapabilityStatus.SUSPENDED) throw new ForbiddenException('Contact CarMazium about this suspended service.');
        if (input?.accepted !== true || input?.registeredBusiness !== true) {
            throw new BadRequestException('Confirm your registered business details and accept the service declaration.');
        }
        const details: Record<string, string | boolean | number> = {};
        for (const field of ['businessName', 'businessAddress', 'phone'] as const) {
            const value = input[field];
            if (typeof value !== 'string' || !value.trim() || value.length > 500) throw new BadRequestException(`Enter valid ${field} details.`);
            details[field] = value.trim();
        }
        const declaration = { ...details, registeredBusiness: true, version: 1, acceptedAt: new Date().toISOString(), acceptedBy: userId };
        await this.prisma.contractorCapability.update({ where: { id: capabilityId }, data: { providerDeclaration: declaration } });
        // Retain an audit entry for every declaration, including renewals.
        await this.addCapabilityAuditNote(userId, capabilityId, `Business declaration v1 accepted: ${JSON.stringify(declaration)}`);
        const summary = await getCapabilityVerificationSummary(this.prisma, capabilityId);
        if (capability.status !== CapabilityStatus.APPROVED) {
            await this.prisma.contractorCapability.update({ where: { id: capabilityId }, data: { verificationStatus: summary.ready ? 'READY' : 'IN_REVIEW' } });
        }
        return this.providerCapabilityVerification(userId, capabilityId);
    }

    async providerCapabilityVerification(userId: string, capabilityId: string) {
        const capability = await this.ownedCapability(userId, capabilityId);
        const [verification, attachments] = await Promise.all([
            getCapabilityVerificationSummary(this.prisma, capabilityId),
            this.listCapabilityEvidence(capabilityId),
        ]);
        return {
            capabilityId,
            serviceType: capability.serviceType,
            verification,
            attachments,
        };
    }

    async uploadProviderCapabilityDocument(
        userId: string,
        capabilityId: string,
        file: any,
        input: CapabilityEvidenceUploadInput,
    ) {
        const capability = await this.ownedCapability(userId, capabilityId);
        const requirement = capabilityEvidenceRequirement(capability.serviceType, input?.evidenceType);
        if (!requirement) {
            throw new BadRequestException('Choose a verification evidence type required for this service.');
        }

        const validFrom = this.parseOptionalDate(input?.validFrom, 'Valid-from date');
        const expiresAt = this.parseOptionalDate(input?.expiresAt, 'Expiry date');
        if (requirement.expiryRequired && !expiresAt) {
            throw new BadRequestException(`${requirement.title} requires an expiry date.`);
        }
        if (expiresAt && expiresAt <= new Date()) {
            throw new BadRequestException('Verification evidence must be current and not already expired.');
        }
        if (validFrom && expiresAt && validFrom > expiresAt) {
            throw new BadRequestException('Valid-from date cannot be after the expiry date.');
        }

        const existing = await this.listCapabilityEvidence(capabilityId);
        if (existing.filter((e) => e.kind === 'DOCUMENT' || e.kind === 'PHOTO').length >= 30) {
            throw new BadRequestException('A maximum of 30 verification evidence files can be retained on one service application.');
        }
        if (!file) throw new BadRequestException('Choose a document to upload.');

        const entry = await this.uploadDocument(
            'CAPABILITY',
            capabilityId,
            userId,
            file,
            input?.label,
            {
                type: input.evidenceType,
                status: 'PENDING',
                issuer: this.cleanText(input?.issuer, 160),
                reference: this.cleanText(input?.reference, 160),
                validFrom,
                expiresAt,
            },
        );

        if (capability.status !== CapabilityStatus.APPROVED) {
            await this.prisma.contractorCapability.update({
                where: { id: capabilityId },
                data: {
                    verificationStatus: 'IN_REVIEW',
                    verificationCompletedAt: null,
                    verificationExpiresAt: null,
                    verificationReminder30SentAt: null,
                    verificationReminder7SentAt: null,
                },
            });
        }
        // Notify once when the provider begins a new evidence-review cycle, not for every file.
        // This does not approve documents or bypass the existing service-specific KYC gates.
        if (capability.status !== CapabilityStatus.APPROVED
            && capability.verificationStatus !== 'IN_REVIEW') {
            try {
                const admins = await this.prisma.user.findMany({
                    where: { role: 'ADMIN', deletedAt: null },
                    select: { id: true },
                });
                for (const admin of admins) {
                    try {
                        await this.notifications.create({
                            userId: admin.id,
                            type: 'SERVICE_CAPABILITY_EVIDENCE_SUBMITTED',
                            title: 'Provider KYC evidence awaiting review',
                            message: `A provider uploaded verification evidence for ${capability.serviceType}. Check the full document checklist before approval.`,
                            link: `/dashboard/admin/services/providers/${capabilityId}`,
                            entityType: 'SERVICE_CAPABILITY',
                            entityId: capabilityId,
                        } as any);
                    } catch (error: any) {
                        this.logger.warn(`Unable to notify admin of provider evidence ${capabilityId}: ${error?.message}`);
                    }
                }
            } catch (error: any) {
                this.logger.warn(`Unable to list admins for provider evidence ${capabilityId}: ${error?.message}`);
            }
        }
        return entry;
    }

    async deleteProviderCapabilityDocument(userId: string, capabilityId: string, entryId: string) {
        const capability = await this.ownedCapability(userId, capabilityId);
        const result = await this.deleteStoredEntry('CAPABILITY', capabilityId, entryId, userId);
        if (capability.status !== CapabilityStatus.APPROVED) {
            const summary = await getCapabilityVerificationSummary(this.prisma, capabilityId);
            await this.prisma.contractorCapability.update({
                where: { id: capabilityId },
                data: { verificationStatus: pendingVerificationStatus(summary.requirements, summary.declarationRequired ? summary.declarationCurrent : undefined) },
            });
        }
        return result;
    }

    private async refreshCapabilityVerificationAfterMutation(
        capabilityId: string,
        capabilityStatus: CapabilityStatus,
        adminId: string,
        now = new Date(),
    ) {
        const summary = await getCapabilityVerificationSummary(this.prisma, capabilityId);
        if (capabilityStatus === CapabilityStatus.APPROVED && summary.ready && summary.recommendedExpiresAt) {
            await this.prisma.contractorCapability.update({
                where: { id: capabilityId },
                data: {
                    verificationStatus: 'VERIFIED',
                    verificationExpiresAt: summary.recommendedExpiresAt,
                    verificationReminder30SentAt: null,
                    verificationReminder7SentAt: null,
                },
            });
        } else if (capabilityStatus === CapabilityStatus.APPROVED) {
            await this.prisma.contractorCapability.update({
                where: { id: capabilityId },
                data: {
                    // Retain the previously approved business status and audit dates.
                    // Incomplete or expired insurance blocks NEW jobs via verificationStatus,
                    // but a second certificate must not erase the original approval.
                    verificationStatus: 'REVERIFICATION_REQUIRED',
                    verificationReminder30SentAt: null,
                    verificationReminder7SentAt: null,
                    reviewNote: 'Verification evidence changed and must be reviewed again before taking new work.',
                },
            });
        } else {
            await this.prisma.contractorCapability.update({
                where: { id: capabilityId },
                data: {
                    verificationStatus: pendingVerificationStatus(summary.requirements, summary.declarationRequired ? summary.declarationCurrent : undefined),
                    verificationCompletedAt: null,
                    verificationExpiresAt: null,
                    verificationReminder30SentAt: null,
                    verificationReminder7SentAt: null,
                },
            });
        }
        return getCapabilityVerificationSummary(this.prisma, capabilityId);
    }

    async adminUpdateProviderDetails(
        adminId: string,
        capabilityId: string,
        input: AdminProviderDetailsUpdateInput,
    ) {
        const businessName = this.cleanText(input?.businessName, 120);
        if (!businessName) throw new BadRequestException('Business name is required.');
        const phone = this.cleanText(input?.phone, 30);
        const serviceArea = this.cleanText(input?.serviceArea, 200);

        const capability = await this.prisma.contractorCapability.findUnique({
            where: { id: capabilityId },
            include: {
                contractor: {
                    include: {
                        user: {
                            select: {
                                dealerProfile: { select: { id: true } },
                            },
                        },
                    },
                },
            },
        });
        if (!capability) throw new NotFoundException('Provider application not found.');

        await this.prisma.$transaction(async (tx) => {
            await tx.contractorProfile.update({
                where: { id: capability.contractor.id },
                data: { businessName, phone, serviceArea },
            });
            const dealerProfileId = capability.contractor.user?.dealerProfile?.id;
            if (dealerProfileId) {
                await tx.dealerProfile.update({
                    where: { id: dealerProfileId },
                    data: {
                        companyName: businessName,
                        phone,
                        businessAddress: serviceArea,
                    },
                });
            }
        });

        await this.addCapabilityAuditNote(
            adminId,
            capabilityId,
            'Admin corrected provider business details (business name, phone and/or service area).',
        );

        return this.adminCapabilityDetail(capabilityId);
    }

    async adminUploadCapabilityDocument(
        adminId: string,
        capabilityId: string,
        file: any,
        input: CapabilityEvidenceUploadInput,
    ) {
        const capability = await this.prisma.contractorCapability.findUnique({
            where: { id: capabilityId },
            select: { id: true, serviceType: true, status: true },
        });
        if (!capability) throw new NotFoundException('Provider application not found.');

        const requirement = capabilityEvidenceRequirement(capability.serviceType, input?.evidenceType);
        if (!requirement) {
            throw new BadRequestException('Choose a verification evidence type required for this service.');
        }
        const validFrom = this.parseOptionalDate(input?.validFrom, 'Valid-from date');
        const expiresAt = this.parseOptionalDate(input?.expiresAt, 'Expiry date');
        if (requirement.expiryRequired && !expiresAt) {
            throw new BadRequestException(`${requirement.title} requires an expiry date.`);
        }
        if (expiresAt && expiresAt <= new Date()) {
            throw new BadRequestException('Verification evidence must be current and not already expired.');
        }
        if (validFrom && expiresAt && validFrom > expiresAt) {
            throw new BadRequestException('Valid-from date cannot be after the expiry date.');
        }
        if (!file) throw new BadRequestException('Choose a document to upload.');

        const existing = await this.listCapabilityEvidence(capabilityId);
        if (existing.length >= 30) {
            throw new BadRequestException('A maximum of 30 verification evidence files can be retained on one service application.');
        }

        const evidence = await this.uploadDocument(
            'CAPABILITY',
            capabilityId,
            adminId,
            file,
            input?.label,
            {
                type: input.evidenceType,
                status: 'PENDING',
                issuer: this.cleanText(input?.issuer, 160),
                reference: this.cleanText(input?.reference, 160),
                validFrom,
                expiresAt,
            },
        );
        const verification = await this.refreshCapabilityVerificationAfterMutation(
            capabilityId,
            capability.status,
            adminId,
        );
        return { evidence, verification };
    }

    async adminUpdateCapabilityEvidenceMetadata(
        adminId: string,
        capabilityId: string,
        entryId: string,
        input: AdminCapabilityEvidenceMetadataInput,
    ) {
        const capability = await this.prisma.contractorCapability.findUnique({
            where: { id: capabilityId },
            select: { id: true, serviceType: true, status: true },
        });
        if (!capability) throw new NotFoundException('Provider application not found.');

        const rows = await this.prisma.$queryRaw<any[]>(Prisma.sql`
            SELECT "id", "kind", "evidenceType", "evidenceStatus"
            FROM "service_case_entries"
            WHERE "id" = ${entryId}
              AND "scope" = 'CAPABILITY'
              AND "entityId" = ${capabilityId}
            LIMIT 1
        `);
        const entry = rows[0];
        if (!entry) throw new NotFoundException('Verification evidence not found.');
        if (entry.kind !== 'DOCUMENT' && entry.kind !== 'PHOTO') {
            throw new BadRequestException('Only verification document metadata can be edited.');
        }
        if (entry.evidenceStatus === 'SUPERSEDED') {
            throw new BadRequestException('Superseded evidence is retained for audit and cannot be edited.');
        }

        const evidenceType = input?.evidenceType || entry.evidenceType;
        const requirement = capabilityEvidenceRequirement(capability.serviceType, evidenceType);
        if (!requirement) {
            throw new BadRequestException('Choose a verification evidence type required for this service.');
        }
        const validFrom = this.parseOptionalDate(input?.validFrom, 'Valid-from date');
        const expiresAt = this.parseOptionalDate(input?.expiresAt, 'Expiry date');
        if (requirement.expiryRequired && !expiresAt) {
            throw new BadRequestException(`${requirement.title} requires an expiry date.`);
        }
        if (expiresAt && expiresAt <= new Date()) {
            throw new BadRequestException('Verification evidence must be current and not already expired.');
        }
        if (validFrom && expiresAt && validFrom > expiresAt) {
            throw new BadRequestException('Valid-from date cannot be after the expiry date.');
        }

        const label = this.cleanText(input?.label, 160);
        const issuer = this.cleanText(input?.issuer, 160);
        const reference = this.cleanText(input?.reference, 160);
        const resetReview = entry.evidenceStatus !== 'PENDING';

        await this.prisma.$executeRaw(Prisma.sql`
            UPDATE "service_case_entries"
            SET
                "label" = ${label},
                "evidenceType" = ${evidenceType},
                "evidenceIssuer" = ${issuer},
                "evidenceReference" = ${reference},
                "evidenceValidFrom" = ${validFrom},
                "evidenceExpiresAt" = ${expiresAt},
                "evidenceStatus" = 'PENDING',
                "evidenceReviewedAt" = NULL,
                "evidenceReviewedById" = NULL,
                "evidenceReviewNote" = ${resetReview ? 'Metadata changed by admin; evidence requires re-review.' : null}
            WHERE "id" = ${entryId}
              AND "scope" = 'CAPABILITY'
              AND "entityId" = ${capabilityId}
        `);

        const verification = await this.refreshCapabilityVerificationAfterMutation(
            capabilityId,
            capability.status,
            adminId,
        );
        await this.addCapabilityAuditNote(
            adminId,
            capabilityId,
            `Admin edited verification evidence metadata for entry ${entryId}; the evidence was returned to pending review.`,
        );
        const evidence = (await this.listCapabilityEvidence(capabilityId))
            .find((item) => item.id === entryId) ?? null;
        return { evidence, verification, editedByAdminId: adminId };
    }

    async adminCapabilityDetail(capabilityId: string) {
        const capability = await this.prisma.contractorCapability.findUnique({
            where: { id: capabilityId },
            include: {
                contractor: {
                    select: {
                        id: true,
                        businessName: true,
                        phone: true,
                        serviceArea: true,
                        rating: true,
                        totalReviews: true,
                        user: {
                            select: {
                                id: true,
                                firstName: true,
                                lastName: true,
                                email: true,
                                phone: true,
                                stripeConnectAccountId: true,
                                stripeConnectOnboardingComplete: true,
                            },
                        },
                    },
                },
                reviewedBy: { select: { firstName: true, lastName: true } },
            },
        });
        if (!capability) throw new NotFoundException('Provider application not found.');
        const [caseEntries, verification, statusHistory] = await Promise.all([
            this.listEntries('CAPABILITY', capabilityId),
            getCapabilityVerificationSummary(this.prisma, capabilityId),
            this.prisma.$queryRaw<any[]>(Prisma.sql`
                SELECT
                    h."id", h."capabilityId", h."fromStatus"::text AS "fromStatus",
                    h."toStatus"::text AS "toStatus", h."adminId", h."note", h."createdAt",
                    u."firstName" AS "adminFirstName",
                    u."lastName" AS "adminLastName",
                    u."email" AS "adminEmail"
                FROM "service_capability_status_history" h
                LEFT JOIN "users" u ON u."id" = h."adminId"
                WHERE h."capabilityId" = ${capabilityId}
                ORDER BY h."createdAt" ASC, h."id" ASC
            `),
        ]);
        const attachments = caseEntries.filter((entry) => entry.kind === 'DOCUMENT' || entry.kind === 'PHOTO');
        const auditEntries = caseEntries.filter((entry) => entry.kind === 'NOTE');
        return { ...capability, attachments, auditEntries, verification, statusHistory };
    }

    async adminReviewCapabilityEvidence(
        adminId: string,
        capabilityId: string,
        entryId: string,
        input: CapabilityEvidenceReviewInput,
    ) {
        if (!APPROVABLE_EVIDENCE_STATUSES.includes(input.status as any)) {
            throw new BadRequestException('Evidence review status must be APPROVED or REJECTED.');
        }

        const capability = await this.prisma.contractorCapability.findUnique({
            where: { id: capabilityId },
            select: { id: true, serviceType: true, status: true },
        });
        if (!capability) throw new NotFoundException('Provider application not found.');

        const rows = await this.prisma.$queryRaw<any[]>(Prisma.sql`
            SELECT
                "id", "scope", "entityId", "evidenceType", "evidenceStatus", "evidenceValidFrom", "evidenceExpiresAt",
                "submittedById", "kind", "evidenceIssuer", "evidenceReference", "storagePath",
                "label", "note", "evidenceReviewedAt", "evidenceReviewedById", "evidenceReviewNote"
            FROM "service_case_entries"
            WHERE "id" = ${entryId}
              AND "scope" = 'CAPABILITY'
              AND "entityId" = ${capabilityId}
            LIMIT 1
        `);
        const entry = rows[0];
        if (!entry) throw new NotFoundException('Verification evidence not found.');
        if (!entry.evidenceType) throw new BadRequestException('This file is not classified verification evidence.');
        if (typeof input.expectedVersion !== 'string' || input.expectedVersion !== capabilityEvidenceVersion(entry)) {
            throw new ConflictException('Verification evidence changed or its review version is missing. Reload the page and review the current document.');
        }

        const requirement = capabilityEvidenceRequirement(capability.serviceType, entry.evidenceType);
        if (!requirement) throw new BadRequestException('This evidence type does not belong to this service.');

        const reviewedExpiry = input.expiresAt !== undefined
            ? this.parseOptionalDate(input.expiresAt, 'Expiry date')
            : entry.evidenceExpiresAt
                ? new Date(entry.evidenceExpiresAt)
                : null;

        const now = new Date();
        if (input.status === 'APPROVED') {
            if (requirement.expiryRequired && !reviewedExpiry) {
                throw new BadRequestException(`${requirement.title} requires an expiry date before approval.`);
            }
            const dateError = capabilityEvidenceDateError(entry.evidenceValidFrom, reviewedExpiry, requirement.expiryRequired, now);
            if (dateError) throw new BadRequestException(dateError);
        }

        const note = this.cleanText(input.reviewNote, 1000);
        await this.prisma.$transaction(async (tx) => {
            if (input.status === 'APPROVED') {
                await tx.$executeRaw(Prisma.sql`
                    UPDATE "service_case_entries"
                    SET
                        "evidenceStatus" = 'SUPERSEDED',
                        "evidenceReviewNote" = COALESCE("evidenceReviewNote", 'Superseded by newer approved evidence.')
                    WHERE "scope" = 'CAPABILITY'
                      AND "entityId" = ${capabilityId}
                      AND "evidenceType" = ${entry.evidenceType}
                      AND "evidenceStatus" = 'APPROVED'
                      AND "id" <> ${entryId}
                `);
            }

            const changed = await tx.$executeRaw(Prisma.sql`
                UPDATE "service_case_entries"
                SET
                    "evidenceStatus" = ${input.status},
                    "evidenceExpiresAt" = ${reviewedExpiry},
                    "evidenceReviewedAt" = ${now},
                    "evidenceReviewedById" = ${adminId},
                    "evidenceReviewNote" = ${note}
                WHERE "id" = ${entryId}
                  AND "scope" = 'CAPABILITY'
                  AND "entityId" = ${capabilityId}
                  AND "evidenceType" IS NOT DISTINCT FROM ${entry.evidenceType}
                  AND "evidenceStatus" IS NOT DISTINCT FROM ${entry.evidenceStatus}
                  AND "kind" IS NOT DISTINCT FROM ${entry.kind}
                  AND "evidenceIssuer" IS NOT DISTINCT FROM ${entry.evidenceIssuer ?? null}
                  AND "evidenceReference" IS NOT DISTINCT FROM ${entry.evidenceReference ?? null}
                  AND "evidenceValidFrom" IS NOT DISTINCT FROM ${entry.evidenceValidFrom ?? null}::timestamp
                  AND "evidenceExpiresAt" IS NOT DISTINCT FROM ${entry.evidenceExpiresAt ?? null}::timestamp
                  AND "storagePath" IS NOT DISTINCT FROM ${entry.storagePath ?? null}
                  AND "submittedById" IS NOT DISTINCT FROM ${entry.submittedById ?? null}
                  AND "label" IS NOT DISTINCT FROM ${entry.label ?? null}
                  AND "note" IS NOT DISTINCT FROM ${entry.note ?? null}
                  AND "evidenceReviewedAt" IS NOT DISTINCT FROM ${entry.evidenceReviewedAt ?? null}::timestamp
                  AND "evidenceReviewedById" IS NOT DISTINCT FROM ${entry.evidenceReviewedById ?? null}
                  AND "evidenceReviewNote" IS NOT DISTINCT FROM ${entry.evidenceReviewNote ?? null}
            `);
            if (changed !== 1) throw new ConflictException('Verification evidence changed during review. Reload before approving or rejecting it.');
        });

        const summary = await getCapabilityVerificationSummary(this.prisma, capabilityId);
        const approvedAndReady = capability.status === CapabilityStatus.APPROVED
            && summary.ready
            && !!summary.recommendedExpiresAt;

        await this.prisma.contractorCapability.update({
            where: { id: capabilityId },
            data: approvedAndReady
                ? {
                    verificationStatus: 'VERIFIED',
                    verificationCompletedAt: now,
                    verificationExpiresAt: summary.recommendedExpiresAt,
                    verificationReminder30SentAt: null,
                    verificationReminder7SentAt: null,
                }
                : capability.status === CapabilityStatus.APPROVED
                    ? {
                        // Preserve the business approval when one of several required
                        // insurance certificates is still missing. New work is blocked
                        // by verificationStatus, not by erasing the audit record.
                        verificationStatus: 'REVERIFICATION_REQUIRED',
                        verificationReminder30SentAt: null,
                        verificationReminder7SentAt: null,
                        reviewNote: 'Verification evidence is no longer sufficient. Re-verification is required before taking new work.',
                    }
                    : {
                        verificationStatus: pendingVerificationStatus(summary.requirements, summary.declarationRequired ? summary.declarationCurrent : undefined),
                        verificationCompletedAt: null,
                        verificationExpiresAt: null,
                        verificationReminder30SentAt: null,
                        verificationReminder7SentAt: null,
                    },
        });

        return {
            evidence: (await this.listCapabilityEvidence(capabilityId)).find((item) => item.id === entryId) ?? null,
            verification: await getCapabilityVerificationSummary(this.prisma, capabilityId),
        };
    }

    async adminJobDetail(jobId: string) {
        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            include: {
                vehicles: { include: { listing: { select: { id: true, slug: true, title: true } } } },
                customer: {
                    select: { id: true, firstName: true, lastName: true, email: true, phone: true },
                },
                contractor: {
                    select: {
                        id: true,
                        businessName: true,
                        phone: true,
                        rating: true,
                        totalReviews: true,
                        serviceArea: true,
                        user: {
                            select: { firstName: true, lastName: true, email: true, phone: true },
                        },
                    },
                },
                quotes: {
                    orderBy: { amountPence: 'asc' },
                    include: {
                        contractor: {
                            select: {
                                id: true,
                                businessName: true,
                                phone: true,
                                rating: true,
                                totalReviews: true,
                                serviceArea: true,
                                user: { select: { firstName: true, lastName: true, email: true, phone: true } },
                            },
                        },
                    },
                },
                payment: {include:{feePolicy:{select:{allocationVersion:true}}}},
            },
        });
        if (!job) throw new NotFoundException('Service job not found.');
        const [caseEntries, settlementOperations, paymentAuditEvents] = await Promise.all([
            this.listEntries('DISPUTE', jobId),
            this.prisma.$queryRaw<any[]>(Prisma.sql`
                SELECT
                    s."id", s."jobId", s."paymentId", s."adminId", s."outcome",
                    s."status", s."note", s."externalReference", s."error",
                    s."attemptCount", s."completedAt", s."createdAt", s."updatedAt",
                    u."firstName" AS "adminFirstName",
                    u."lastName" AS "adminLastName",
                    u."email" AS "adminEmail"
                FROM ${refundHistory(this.config)} s
                LEFT JOIN "users" u ON u."id" = s."adminId"
                WHERE s."jobId" = ${jobId}
                ORDER BY s."createdAt" ASC, s."id" ASC
            `),
            this.prisma.$queryRaw<any[]>(Prisma.sql`
                SELECT
                    a."id", a."paymentId", a."jobId",
                    a."fromStatus"::text AS "fromStatus",
                    a."toStatus"::text AS "toStatus",
                    a."stripeTransferId", a."stripePaymentIntentId", a."createdAt"
                FROM "service_payment_audit_events" a
                WHERE a."jobId" = ${jobId}
                ORDER BY a."createdAt" ASC, a."id" ASC
            `),
        ]);
        const {feePolicy,...payment} = job.payment ?? {};
        const pendingRefund=settlementOperations.find(op =>
            ['STARTED','REQUIRES_RECONCILIATION'].includes(op.status) &&
            op.externalReference?.startsWith('qa-refund-v1:'));
        const refundWriteUntil=pendingRefund && refundExecutionEnabled(this.config)
            ? refundWriteDeadline(new Date(pendingRefund.createdAt)).toISOString() : null;
        return { ...job, payment:job.payment ? payment : null,refundWriteUntil,
            ...(this.config.get('TRADEXCHANGE_PAYOUT_MATCH_ENABLED') === 'true' && job.payment &&
                [job.payment.stripeTransferId,job.payment.originalTransferId,job.payment.settlementTransferId].some(id=>id?.startsWith('tr_'))
                ? { payoutLookupAvailable: true } : {}),
            customerChargeReviewOnly:feePolicy?.allocationVersion === CUSTOMER_CHARGE_POLICY,
            caseEntries, settlementOperations, paymentAuditEvents };
    }

    async adminLeadDetail(leadId: string) {
        await this.prisma.$executeRaw(Prisma.sql`
            UPDATE "service_leads"
            SET "status" = 'EXPIRED', "updatedAt" = CURRENT_TIMESTAMP
            WHERE "id" = ${leadId} AND "status" = 'OPEN' AND "expiresAt" <= CURRENT_TIMESTAMP
        `);

        const leads = await this.prisma.$queryRaw<any[]>(Prisma.sql`
            SELECT * FROM "service_leads" WHERE "id" = ${leadId} LIMIT 1
        `);
        const lead = leads[0];
        if (!lead) throw new NotFoundException('Finance / Warranty enquiry not found.');

        const recipients = await this.prisma.$queryRaw<any[]>(Prisma.sql`
            SELECT
                r.*, cp."businessName", cp."serviceArea", cp."rating", cp."totalReviews",
                u."firstName" AS "providerFirstName", u."lastName" AS "providerLastName",
                u."email" AS "providerEmail", u."phone" AS "providerPhone"
            FROM "service_lead_recipients" r
            JOIN "contractor_profiles" cp ON cp."id" = r."contractorId"
            JOIN "users" u ON u."id" = cp."userId"
            WHERE r."leadId" = ${leadId}
            ORDER BY r."createdAt" ASC
        `);
        return {
            ...lead,
            recipientCount: recipients.length,
            responseCount: recipients.filter((r) => r.status === 'RESPONDED').length,
            recipients: recipients.map((r) => ({
                ...r,
                representativeApr: r.representativeApr == null ? null : Number(r.representativeApr),
            })),
        };
    }

    private customerPermissions() { return new ServiceCustomerPermissionsService(this.prisma, this.config); }

    async customerCompletionEvidence(userId: string, jobId: string) {
        const permissions = this.customerPermissions();
        const { customerId } = await permissions.job(userId, 'BOOK', jobId);
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, select: { customerId: true } });
        if (!job || job.customerId !== customerId) throw new ForbiddenException('Not a booking customer.');
        const evidence = await this.completionEvidence(jobId);
        await permissions.job(userId, 'BOOK', jobId, undefined, customerId);
        return evidence;
    }

    async customerAddDisputeEntry(userId: string, jobId: string, input: ServiceCaseEntryInput, path: string | null = null, kind: ServiceCaseEntryKind = 'NOTE') {
        return this.prisma.$transaction(async tx => {
            const permissions = this.customerPermissions();
            const actor = await permissions.job(userId, 'BOOK', jobId, tx);
            await tx.$queryRaw(Prisma.sql`SELECT id FROM service_jobs WHERE id = ${jobId} FOR UPDATE`);
            const job = await tx.serviceJob.findUnique({ where: { id: jobId }, select: { customerId: true, status: true } });
            if (!job || job.customerId !== actor.customerId) throw new ForbiddenException('Not a booking customer.');
            if (job.status !== ServiceJobStatus.DISPUTED) throw new BadRequestException('Case evidence requires an open dispute.');
            const entry = await this.insertEntry('DISPUTE', jobId, userId, input, [kind], path, undefined, tx);
            await permissions.audit(tx, actor, path ? 'CUSTOMER_CASE_FILE_ADDED' : 'CUSTOMER_CASE_NOTE_ADDED', jobId);
            return entry;
        });
    }

    async customerUploadDisputeDocument(userId: string, jobId: string, file: any, label?: string) {
        const { customerId } = await this.customerPermissions().job(userId, 'BOOK', jobId);
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, select: { customerId: true, status: true } });
        if (!job || job.customerId !== customerId) throw new ForbiddenException('Not a booking customer.');
        if (job.status !== ServiceJobStatus.DISPUTED) throw new BadRequestException('Case evidence requires an open dispute.');
        // Upload is private. Recheck and lock authority/status before linking it;
        // uploadDocument removes the unlinked file if that check loses a race.
        return this.uploadDocument('DISPUTE', jobId, userId, file, label, undefined,
            (input, kind, path) => this.customerAddDisputeEntry(userId, jobId, input, path, kind));
    }

    async completionEvidence(jobId: string) {
        const entries = await this.listEntries('COMPLETION', jobId);
        const proofs = await this.prisma.$queryRaw<any[]>(Prisma.sql`SELECT summary, "evidenceIds", "createdAt"
            FROM marketplace_completion_proofs WHERE "jobId" = ${jobId}`);
        return { entries: entries.map(e => ({ id: e.id, kind: e.kind, label: e.label, url: e.url, createdAt: e.createdAt })), proof: proofs[0] ?? null };
    }

    async uploadCompletionEvidence(userId: string, contractorId: string, jobId: string, file: any, label?: string) {
        const job = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: { marketplaceBooking: true, payment: true } });
        if (!job || job.contractorId !== contractorId || job.marketplaceBooking?.completionPolicyVersion !== 1) throw new NotFoundException('Booking not found.');
        if (job.status !== ServiceJobStatus.IN_PROGRESS || job.payment?.status !== ServicePaymentStatus.PAID)
            throw new BadRequestException('Upload completion evidence while paid work is in progress.');
        const [count] = await this.prisma.$queryRaw<any[]>(Prisma.sql`SELECT COUNT(*)::int AS count FROM service_case_entries
            WHERE scope = 'COMPLETION' AND "entityId" = ${jobId}`);
        if (count.count >= 20) throw new BadRequestException('This booking already has twenty completion files. Contact support if more are required.');
        if (!file) throw new BadRequestException('Choose a completion photo or report.');
        return this.uploadDocument('COMPLETION', jobId, userId, file, label);
    }

    async adminAddDisputeEntry(adminId: string, jobId: string, input: ServiceCaseEntryInput) {
        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            select: { status: true },
        });
        if (!job) throw new NotFoundException('Service job not found.');
        if (job.status !== ServiceJobStatus.DISPUTED) {
            throw new BadRequestException('Case notes and evidence can only be added while the job is disputed.');
        }
        return this.insertEntry('DISPUTE', jobId, adminId, input, ['NOTE']);
    }

    async adminUploadDisputeDocument(adminId: string, jobId: string, file: any, label?: string) {
        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            select: { status: true },
        });
        if (!job) throw new NotFoundException('Service job not found.');
        if (job.status !== ServiceJobStatus.DISPUTED) {
            throw new BadRequestException('Evidence can only be added while the job is disputed.');
        }
        if (!file) throw new BadRequestException('Choose an evidence file to upload.');
        return this.uploadDocument('DISPUTE', jobId, adminId, file, label);
    }

    async adminDeleteDisputeDocument(jobId: string, entryId: string) {
        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            select: { status: true },
        });
        if (!job) throw new NotFoundException('Service job not found.');
        if (job.status !== ServiceJobStatus.DISPUTED) {
            throw new BadRequestException('Resolved dispute evidence is immutable.');
        }
        return this.deleteStoredEntry('DISPUTE', jobId, entryId);
    }

    private async ensureResolutionCaseEntry(
        adminId: string,
        jobId: string,
        outcome: 'RELEASE' | 'REFUND' | 'PARTIAL_REFUND',
        note?: string | null,
        client: Pick<Prisma.TransactionClient, '$queryRaw'> = this.prisma,
    ) {
        const existing = await client.$queryRaw<any[]>(Prisma.sql`
            SELECT "id"
            FROM "service_case_entries"
            WHERE "scope" = 'DISPUTE'
              AND "entityId" = ${jobId}
              AND "kind" = 'RESOLUTION'
              AND "note" = ${[outcome === 'RELEASE' ? 'Released payment to provider.' : outcome === 'PARTIAL_REFUND' ? 'Partially refunded customer and settled remaining service value.' : 'Refunded customer in full.', this.cleanText(note, 4000)].filter(Boolean).join(' ')}
            LIMIT 1
        `);
        if (existing.length) return;

        const decision = outcome === 'RELEASE'
            ? 'Released payment to provider.'
            : outcome === 'PARTIAL_REFUND' ? 'Partially refunded customer and settled remaining service value.' : 'Refunded customer in full.';
        await this.insertEntry(
            'DISPUTE',
            jobId,
            adminId,
            {
                kind: 'RESOLUTION',
                note: [decision, this.cleanText(note, 4000)].filter(Boolean).join(' '),
            },
            ['RESOLUTION'], null, undefined, client,
        );
    }

    commissionPreviews(jobId: string) {
        return this.services.commissionPreviews(jobId);
    }

    prepareCommissionPreviews(jobId: string, actorId: string, body: unknown) {
        return this.services.prepareCommissionPreviews(jobId, actorId, body);
    }

    adminSupplierReceipts(jobId: string) {
        return this.services.adminSupplierReceipts(jobId);
    }

    recordSupplierReceipt(jobId: string, actorId: string, body: unknown) {
        return this.services.recordSupplierReceipt(jobId, actorId, body);
    }

    pendingRefundCases(after?:string) {
        return this.services.pendingRefundCases(after);
    }

    refundCustomerChargeSandbox(jobId:string,adminId:string,body:unknown) {
        return this.services.refundCustomerChargeSandbox(jobId,adminId,body);
    }

    adminPayoutMatch(jobId: string, body: unknown) {
        return this.services.adminPayoutMatch(jobId, body);
    }

    adminPaymentAllocation(jobId: string, amount?: string) {
        return this.services.adminPaymentDisplay(jobId,amount);
    }

    async adminResolveDispute(
        adminId: string,
        jobId: string,
        input: { outcome: 'RELEASE' | 'REFUND' | 'PARTIAL_REFUND'; note?: string; refundAmountPence?: number },
    ) {
        if (!['RELEASE', 'REFUND', 'PARTIAL_REFUND'].includes(input.outcome)) {
            throw new BadRequestException('Resolution must be RELEASE, REFUND or PARTIAL_REFUND.');
        }

        const note = this.cleanText(input.note, 4000);
        const job = await this.prisma.serviceJob.findUnique({
            where: { id: jobId },
            include: { payment: {include:{feePolicy:{select:{allocationVersion:true}}}} },
        });
        if (!job) throw new NotFoundException('Service job not found.');
        if (!job.payment) throw new BadRequestException('This job has no payment to settle.');
        if (job.payment.feePolicy?.allocationVersion === CUSTOMER_CHARGE_POLICY)
            throw new BadRequestException('This customer charge requires separate reconciliation. No settlement was started.');
        if (job.payment.refundedAt && ['failed', 'canceled'].includes(job.payment.stripeRefundStatus || ''))
            throw new BadRequestException('The recorded refund failed and requires manual Stripe reconciliation before any resolution.');

        const existing = await this.prisma.$queryRaw<any[]>(Prisma.sql`
            SELECT *
            FROM "service_settlement_operations"
            WHERE "jobId" = ${jobId}
              AND "paymentId" = ${job.payment.id}
              AND "outcome" = ${input.outcome}
            LIMIT 1
        `);
        const prior = existing[0];
        const matchesOutcome = (snapshot: any) => input.outcome === 'REFUND'
            ? snapshot?.status === ServiceJobStatus.CANCELLED && snapshot?.payment?.status === ServicePaymentStatus.REFUNDED
                && snapshot.payment.stripeRefundStatus === 'succeeded'
            : snapshot?.status === ServiceJobStatus.RELEASED && snapshot?.payment?.status === ServicePaymentStatus.RELEASED
                && (!snapshot.payment.refundedAt || snapshot.payment.stripeRefundStatus === 'succeeded')
                && (input.outcome === 'RELEASE' || (snapshot.payment.refundAmountPence === input.refundAmountPence && snapshot.payment.stripeRefundStatus === 'succeeded'));



        const refundReviewRequired = (snapshot: any) => snapshot?.payment?.refundedAt
            && ['failed', 'canceled'].includes(snapshot.payment.stripeRefundStatus || '');
        const finalizeOperation = async (operationId: string, externalReference: string | null, write = true) =>
            this.prisma.$transaction(async tx => {
                await tx.$queryRaw`SELECT id FROM service_jobs WHERE id = ${jobId} FOR UPDATE`;
                await tx.$queryRaw`SELECT id FROM service_payments WHERE id = ${job.payment!.id} FOR UPDATE`;
                const current = await tx.serviceJob.findUnique({ where: { id: jobId }, include: { payment: true } });
                if (!current?.payment || current.payment.id !== job.payment!.id || current.payment.jobId !== jobId)
                    throw new ConflictException('Settlement payment changed; reconcile before resolving this case.');
                if (refundReviewRequired(current))
                    throw new ConflictException('The recorded refund failed and requires manual Stripe reconciliation before any resolution.');
                if (!matchesOutcome(current)) throw new ConflictException('Settlement outcome changed; retry reconciliation before resolving this case.');
                if (write) await tx.$executeRaw(Prisma.sql`
                    UPDATE "service_settlement_operations"
                    SET "status" = 'SUCCEEDED', "externalReference" = ${externalReference}, "error" = NULL,
                        "completedAt" = COALESCE("completedAt", CURRENT_TIMESTAMP), "updatedAt" = CURRENT_TIMESTAMP
                    WHERE "id" = ${operationId}
                `);
                // The note shares the same locked snapshot. Keep the existing best-effort
                // mirror behavior without leaving PostgreSQL's transaction aborted.
                await tx.$executeRawUnsafe('SAVEPOINT service_resolution_mirror');
                try {
                    await this.ensureResolutionCaseEntry(adminId, jobId, input.outcome, note, tx);
                    await tx.$executeRawUnsafe('RELEASE SAVEPOINT service_resolution_mirror');
                } catch (mirrorError: any) {
                    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT service_resolution_mirror');
                    await tx.$executeRawUnsafe('RELEASE SAVEPOINT service_resolution_mirror');
                    this.logger.warn(`Settlement ${operationId} is complete but its case-entry mirror could not be restored: ${mirrorError?.message}`);
                }
            }, { timeout: 10000 });
        const recordFailure = async (operationId: string, error: any) => {
            const current = await this.prisma.serviceJob.findUnique({ where: { id: jobId }, include: { payment: true } });
            const expectedClaim = `claim:${input.outcome === 'RELEASE' ? 'release' : 'refund'}:${job.payment!.id}`;
            const status = current?.payment?.stripeTransferId === expectedClaim || refundReviewRequired(current)
                ? 'REQUIRES_RECONCILIATION' : 'FAILED';
            const errorText = this.cleanText(error?.message || String(error), 2000);
            await this.prisma.$executeRaw(Prisma.sql`
                UPDATE "service_settlement_operations"
                SET "status" = ${status}, "externalReference" = NULL, "error" = ${errorText},
                    "completedAt" = NULL, "updatedAt" = CURRENT_TIMESTAMP
                WHERE "id" = ${operationId}
            `);
        };

        if (prior?.status === 'SUCCEEDED' && matchesOutcome(job)) {
            await finalizeOperation(prior.id, prior.externalReference ?? null, false);
            return {
                success: true,
                alreadyResolved: true,
                settlementOperationId: prior.id,
                externalReference: prior.externalReference ?? null,
            };
        }

        const terminalMatchesOutcome = matchesOutcome(job);

        if (!terminalMatchesOutcome) {
            if (job.status !== ServiceJobStatus.DISPUTED) {
                throw new BadRequestException('Job is not disputed.');
            }
            if (![ServicePaymentStatus.PAID, ServicePaymentStatus.RELEASED].includes(job.payment.status as any)) {
                throw new BadRequestException('No held payment to resolve.');
            }
        }

        const operationRows = await this.prisma.$queryRaw<any[]>(Prisma.sql`
            INSERT INTO "service_settlement_operations"
                ("jobId", "paymentId", "adminId", "outcome", "status", "note", "attemptCount", "updatedAt")
            VALUES (
                ${jobId},
                ${job.payment.id},
                ${adminId},
                ${input.outcome},
                'STARTED',
                ${note},
                1,
                CURRENT_TIMESTAMP
            )
            ON CONFLICT ("jobId", "paymentId", "outcome")
            DO UPDATE SET
                "adminId" = EXCLUDED."adminId",
                "note" = EXCLUDED."note",
                "status" = CASE
                    WHEN "service_settlement_operations"."status" = 'SUCCEEDED' AND ${job.status !== ServiceJobStatus.DISPUTED}
                        THEN 'SUCCEEDED'
                    ELSE 'STARTED'
                END,
                "error" = CASE
                    WHEN "service_settlement_operations"."status" = 'SUCCEEDED' AND ${job.status !== ServiceJobStatus.DISPUTED}
                        THEN "service_settlement_operations"."error"
                    ELSE NULL
                END,
                "attemptCount" = CASE
                    WHEN "service_settlement_operations"."status" = 'SUCCEEDED' AND ${job.status !== ServiceJobStatus.DISPUTED}
                        THEN "service_settlement_operations"."attemptCount"
                    ELSE "service_settlement_operations"."attemptCount" + 1
                END,
                "updatedAt" = CURRENT_TIMESTAMP
            RETURNING *
        `);
        const operation = operationRows[0];

        if (terminalMatchesOutcome) {
            const externalReference = input.outcome === 'RELEASE'
                ? job.payment.stripeTransferId
                : job.payment.stripePaymentIntentId
                    ? `refund:${job.payment.stripePaymentIntentId}`
                    : 'refund:completed';
            try { await finalizeOperation(operation.id, externalReference); }
            catch (error: any) { await recordFailure(operation.id, error); throw error; }
            return {
                success: true,
                alreadyResolved: true,
                settlementOperationId: operation.id,
                externalReference,
            };
        }

        try {
            const result = await this.services.adminResolveDispute(adminId, jobId, {
                outcome: input.outcome,
                note: note ?? undefined,
                refundAmountPence: input.refundAmountPence,
            } as any);
            const externalReference =
                (result as any)?.transferId
                ?? (result as any)?.refundId
                ?? null;

            await finalizeOperation(operation.id, externalReference);

            return {
                ...result,
                settlementOperationId: operation.id,
                externalReference,
            };
        } catch (error: any) {
            const current = await this.prisma.serviceJob.findUnique({
                where: { id: jobId }, include: { payment: true },
            });
            if (matchesOutcome(current)) {
                const externalReference = input.outcome === 'RELEASE'
                    ? current?.payment?.stripeTransferId ?? null
                    : current?.payment?.stripePaymentIntentId ? 'refund:' + current.payment.stripePaymentIntentId : 'refund:completed';
                try {
                    await finalizeOperation(operation.id, externalReference);
                    return { success: true, recovered: true, settlementOperationId: operation.id, externalReference };
                } catch (finalizationError: any) {
                    await recordFailure(operation.id, finalizationError);
                    throw finalizationError;
                }
            }
            await recordFailure(operation.id, error);
            throw error;
        }
    }
}
