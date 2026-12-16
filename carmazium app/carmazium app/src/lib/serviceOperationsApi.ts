import { apiClient } from './apiClient';

export type CapabilityEvidenceType =
  | 'BUSINESS_IDENTITY'
  | 'DELIVERY_BUSINESS_INSURANCE'
  | 'DELIVERY_PUBLIC_LIABILITY'
  | 'INSPECTION_PUBLIC_LIABILITY'
  | 'DELIVERY_GOODS_IN_TRANSIT'
  | 'INSPECTION_BUSINESS_INSURANCE'
  | 'INSPECTION_QUALIFICATION'
  | 'FINANCE_REGULATORY_AUTHORITY'
  | 'WARRANTY_REGULATORY_AUTHORITY'
  | 'WARRANTY_PRODUCT_AUTHORITY';

export type CapabilityEvidenceStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';

export interface CapabilityVerificationRequirement {
  type: CapabilityEvidenceType;
  title: string;
  description: string;
  expiryRequired: boolean;
  optional?: boolean;
  state: 'SATISFIED' | 'PENDING' | 'REJECTED' | 'MISSING';
  currentEvidenceId: string | null;
  approvedEvidenceId: string | null;
  evidenceExpiresAt: string | null;
}

export interface ServiceCaseEntry {
  id: string;
  label: string | null;
  url: string | null;
  createdAt: string;
  evidenceType?: CapabilityEvidenceType | null;
  evidenceStatus?: CapabilityEvidenceStatus | null;
  evidenceIssuer?: string | null;
  evidenceReference?: string | null;
  evidenceValidFrom?: string | null;
  evidenceExpiresAt?: string | null;
  evidenceReviewNote?: string | null;
}

export interface ProviderBusinessDeclaration {
  businessName: string; businessAddress: string; phone: string; registeredBusiness: boolean; acceptedAt?: string;
}
export interface CapabilityVerificationDetail {
  capabilityId: string;
  serviceType: 'DELIVERY' | 'INSPECTION' | 'FINANCE' | 'WARRANTY';
  verification: {
    declarationRequired?: boolean;
    declarationCurrent?: boolean;
    declaration?: ProviderBusinessDeclaration | null;
    capabilityId: string;
    serviceType: 'DELIVERY' | 'INSPECTION' | 'FINANCE' | 'WARRANTY';
    capabilityStatus: string;
    verificationStatus: string;
    verificationCompletedAt: string | null;
    verificationExpiresAt: string | null;
    ready: boolean;
    recommendedExpiresAt: string | null;
    requirements: CapabilityVerificationRequirement[];
  };
  attachments: ServiceCaseEntry[];
}

export interface MobileEvidenceFile {
  uri: string;
  name: string;
  mimeType?: string | null;
  size?: number | null;
}

export interface CapabilityEvidenceUploadInput {
  evidenceType: CapabilityEvidenceType;
  label?: string;
  issuer?: string;
  reference?: string;
  validFrom?: string;
  expiresAt?: string;
}

export async function getCapabilityVerification(
  id: string,
): Promise<CapabilityVerificationDetail> {
  const r = await apiClient<{ data: CapabilityVerificationDetail }>(
    `/services/operations/capabilities/${id}/verification`,
  );
  return r.data;
}

export async function uploadCapabilityAttachment(
  id: string,
  file: MobileEvidenceFile,
  input: CapabilityEvidenceUploadInput,
): Promise<ServiceCaseEntry> {
  const body = new FormData();
  body.append('file', {
    uri: file.uri,
    name: file.name,
    type: file.mimeType || 'application/octet-stream',
  } as any);
  body.append('evidenceType', input.evidenceType);
  if (input.label?.trim()) body.append('label', input.label.trim());
  if (input.issuer?.trim()) body.append('issuer', input.issuer.trim());
  if (input.reference?.trim()) body.append('reference', input.reference.trim());
  if (input.validFrom) body.append('validFrom', input.validFrom);
  if (input.expiresAt) body.append('expiresAt', input.expiresAt);

  const r = await apiClient<{ data: ServiceCaseEntry }>(
    `/services/operations/capabilities/${id}/attachments`,
    { method: 'POST', body, timeoutMs: 30_000 },
  );
  return r.data;
}

export async function deleteCapabilityAttachment(
  id: string,
  entryId: string,
): Promise<void> {
  await apiClient(
    `/services/operations/capabilities/${id}/attachments/${entryId}`,
    { method: 'DELETE' },
  );
}

export async function submitProviderDeclaration(id: string, declaration: ProviderBusinessDeclaration & { accepted: boolean }): Promise<CapabilityVerificationDetail> {
  const r = await apiClient<{ data: CapabilityVerificationDetail }>(`/services/operations/capabilities/${id}/declaration`, { method: 'POST', body: JSON.stringify(declaration) });
  return r.data;
}

export type OperatingBaseAddressSource = 'BUSINESS_ADDRESS' | 'KYC_TRADING_ADDRESS';
export interface OperatingBaseSubmission {
  id: string; revision: number; addressSource: OperatingBaseAddressSource;
  status: 'UNVERIFIED' | 'APPROVED' | 'REJECTED' | 'STALE' | 'WITHDRAWN';
  point: { latitude: number; longitude: number; accuracyMetres: number; capturedAt: string; source: 'FIRST_PARTY_DEVICE' };
  submittedAt: string; submittedById: string; reviewVersion: string;
  withdrawal?: { withdrawnById: string; withdrawnAt: string; reason: string; revokedRevision: number } | null;
  review: { decision: 'APPROVED' | 'REJECTED'; reviewedById: string; reviewedAt: string; note: string } | null;
}
export interface OperatingBaseRecord {
  businessId: string; currentRevision: number; radiusCoverageEnabled: boolean;
  addresses: Record<OperatingBaseAddressSource, string | null>;
  privateProofAvailable: boolean; submissions: OperatingBaseSubmission[];
}
export type OperatingBaseSubmissionInput = {
  expectedRevision: number; addressSource: OperatingBaseAddressSource;
  latitude: number; longitude: number; accuracyMetres: number; capturedAt: string;
  firstPartyAtPremises: true; useExistingPrivateAddressProof: true;
};
const operatingBasePath = (id: string) => '/services/operations/capabilities/' + encodeURIComponent(id) + '/operating-base';
export async function getOperatingBase(id: string): Promise<OperatingBaseRecord> {
  const { data } = await apiClient<{ data: OperatingBaseRecord }>(operatingBasePath(id), { cache: 'no-store' });
  if (!data || typeof data.businessId !== 'string' || !Number.isSafeInteger(data.currentRevision) || data.currentRevision < 0 ||
      typeof data.privateProofAvailable !== 'boolean' || typeof data.radiusCoverageEnabled !== 'boolean' ||
      !data.addresses || ['BUSINESS_ADDRESS', 'KYC_TRADING_ADDRESS'].some(key =>
        data.addresses[key as OperatingBaseAddressSource] !== null && typeof data.addresses[key as OperatingBaseAddressSource] !== 'string') ||
      !Array.isArray(data.submissions) || data.submissions.some(item => !item || typeof item.id !== 'string' ||
        !Number.isSafeInteger(item.revision) || !['UNVERIFIED', 'APPROVED', 'REJECTED', 'STALE', 'WITHDRAWN'].includes(item.status) ||
        typeof item.reviewVersion !== 'string' || !Number.isFinite(Date.parse(item.submittedAt)) ||
        (item.review != null && typeof item.review.note !== 'string') || (item.withdrawal != null && typeof item.withdrawal.reason !== 'string')))
    throw Error('The operating-base record could not be verified. Reload before continuing.');
  return data;
}
export async function submitOperatingBase(id: string, input: OperatingBaseSubmissionInput): Promise<OperatingBaseSubmission> {
  const { data } = await apiClient<{ data: OperatingBaseSubmission }>(operatingBasePath(id), { method: 'POST', body: JSON.stringify(input) });
  return data;
}
