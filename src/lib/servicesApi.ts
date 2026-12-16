import { apiClient } from './apiClient';

export type ServiceType = 'DELIVERY' | 'INSPECTION' | 'FINANCE' | 'WARRANTY';
export type CapabilityStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type ServiceJobStatus =
  | 'OPEN' | 'ACCEPTED' | 'PAID' | 'IN_PROGRESS' | 'COMPLETED' | 'RELEASED'
  | 'CANCELLED' | 'EXPIRED' | 'DISPUTED';
export type ServiceQuoteStatus = 'ACTIVE' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN' | 'EXPIRED';
export type ServicePaymentStatus = 'PENDING' | 'PAID' | 'RELEASED' | 'REFUNDED' | 'FAILED';
export type ServiceLeadStatus = 'OPEN' | 'CLOSED' | 'CANCELLED' | 'EXPIRED';

export const SERVICE_LABELS: Record<ServiceType, string> = {
  DELIVERY: 'Delivery & Recovery',
  INSPECTION: 'Vehicle Inspections',
  FINANCE: 'Vehicle Finance',
  WARRANTY: 'Warranty Providers',
};

export interface ServiceMarketplaceSettings {
  platformFeeRate: number;
  providerShareRate: number;
  acceptedPaymentTimeoutMinutes: number;
}

export interface JobVehicle {
  id?: string;
  registration?: string | null;
  make?: string | null;
  model?: string | null;
  year?: number | null;
  notes?: string | null;
  listingId?: string | null;
  listing?: { id: string; slug: string; title: string } | null;
}

export interface ContractorSummary {
  id: string;
  businessName: string | null;
  phone?: string | null;
  rating: number;
  totalReviews: number;
  serviceArea: string | null;
  user: { firstName: string | null; lastName?: string | null; email?: string; phone?: string | null };
}

export interface ServiceQuote {
  id: string;
  jobId: string;
  contractorId: string;
  amountPence: number;
  message: string | null;
  status: ServiceQuoteStatus;
  validUntil: string | null;
  createdAt: string;
  updatedAt: string;
  contractor?: ContractorSummary;
}

export interface ServiceReview {
  id: string;
  jobId: string;
  customerId: string;
  contractorId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ServicePayment {
  customerPricing?: { supplierPricePence: number; customerServiceChargePence: number } | null;
  refundAmountPence?: number;
  stripeRefundStatus?: string | null;
  externalDisputeStatus?: string | null;
  id: string;
  grossPence: number;
  platformFeePence: number;
  contractorPence: number;
  platformFeeRate: string;
  status: ServicePaymentStatus;
  paidAt: string | null;
  releasedAt: string | null;
  refundedAt: string | null;
}

export interface ServiceJobChange {
  kind: 'CANNOT_ATTEND' | 'NOT_COMPLETED' | 'CANCEL' | 'RESCHEDULE' | 'OTHER';
  reason: string;
  requestedFor?: string | null;
  requestedByRole?: 'customer' | 'provider';
  resolved?: boolean;
}

export interface ServiceJob {
  refundReviewPending?: boolean;
  customerRefundRows?: { label: string; pence: number }[];
  supplierStatement?: { status: 'REVIEW' } | { status: 'VERIFIED'; checkedAt: string; rows: { label: string; pence: number }[] };
  requiresCompletionProof?: boolean;
  customerPermissions?: { canBook: boolean; canPay: boolean };
    directBookingStatus?: "AWAITING_PROVIDER" | "AWAITING_PAYMENT"
    requiresCustomerConfirmation?: boolean;
    directBooking?: boolean
  changeRequest?: ServiceJobChange | null;
  id: string;
  customerId?: string | null;
  serviceType: ServiceType;
  isRecovery: boolean;
  status: ServiceJobStatus;
  title: string;
  description: string | null;
  pickupPostcode: string | null;
  pickupAddress: string | null;
  deliveryPostcode: string | null;
  deliveryAddress: string | null;
  servicePostcode: string | null;
  serviceAddress: string | null;
  requestedFor: string | null;
  expiresAt: string;
  acceptedQuoteId: string | null;
  contractorId: string | null;
  agreedAmountPence: number | null;
  platformFeeRate: string | null;
  platformFeePence: number | null;
  contractorAmountPence: number | null;
  sourceOfferId: string | null;
  sourceAuctionId: string | null;
  acceptedAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  inspectionOutcome?: 'PASS' | 'FAULTS_FOUND' | null;
  inspectionSummary?: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
  vehicles: JobVehicle[];
  customer?: { id: string; firstName: string | null; lastName?: string | null; email?: string; phone?: string | null } | null;
  contractor?: ContractorSummary | null;
  quotes?: ServiceQuote[];
  payment?: ServicePayment | null;
  review?: ServiceReview | null;
  canReview?: boolean;
  _count?: { quotes: number; vehicles?: number };
  /** Current verified paid-job providers matching this service/area. */
  eligibleProviderCount?: number | null;
  viewerRole?: 'customer' | 'contractor' | 'admin' | 'bidder';
  /** Server-computed permission; viewable accepted work does not imply new quote eligibility. */
  canQuote?: boolean;
  canWithdrawQuote?: boolean;
}

export interface ContractorCapability {
  id: string;
  contractorId: string;
  serviceType: ServiceType;
  status: CapabilityStatus;
  appliedAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  verificationStatus: 'NOT_SUBMITTED' | 'IN_REVIEW' | 'READY' | 'VERIFIED' | 'REVERIFICATION_REQUIRED' | 'REJECTED' | string;
  verificationCompletedAt: string | null;
  verificationExpiresAt: string | null;
  verificationReminder30SentAt: string | null;
  verificationReminder7SentAt: string | null;
  jobNationwide: boolean;
  jobPostcodeAreas: string[];
  leadNationwide: boolean;
  leadPostcodeAreas: string[];
  leadMinVehicleValuePence: number | null;
  leadMaxVehicleValuePence: number | null;
  leadMinVehicleYear: number | null;
  leadMaxVehicleMileage: number | null;
  leadMinAnnualIncomePence: number | null;
  leadFinanceTermMinMonths: number | null;
  leadFinanceTermMaxMonths: number | null;
  leadWarrantyLevels: string[];
  leadWarrantyMinMonths: number | null;
  leadWarrantyMaxMonths: number | null;
  contractor?: ContractorSummary & {
    user: { id: string; firstName: string | null; lastName: string | null; email: string; stripeConnectAccountId: string | null; stripeConnectOnboardingComplete: boolean };
  };
  reviewedBy?: { firstName: string | null; lastName: string | null } | null;
}

export interface MyCapabilities {
  profile: { id: string; businessName: string | null; phone: string | null; serviceArea: string | null } | null;
  capabilities: ContractorCapability[];
  stripeConnect: { connected: boolean; complete: boolean };
}

export interface ServiceLeadResponse {
  id?: string;
  recipientId?: string;
  contractorId?: string;
  status?: string;
  headline: string | null;
  message: string | null;
  productName: string | null;
  indicativePricePence: number | null;
  representativeApr: number | null;
  termMonths: number | null;
  businessName?: string | null;
  rating?: number | null;
  totalReviews?: number | null;
  serviceArea?: string | null;
  respondedAt?: string | null;
  matchedAt?: string | null;
  matchSource?: 'AUTO' | 'ADMIN_REMATCH' | string;
  matchReason?: string | null;
  contactDisclosedAt?: string | null;
}

export interface ServiceLead {
  id: string;
  customerId: string;
  serviceType: 'FINANCE' | 'WARRANTY';
  status: ServiceLeadStatus;
  listingId: string | null;
  vehicleRegistration: string | null;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleYear: number | null;
  vehicleMileage: number | null;
  vehicleValuePence: number | null;
  fullName?: string | null;
  email?: string | null;
  phone: string | null;
  postcode: string | null;
  summary: string | null;
  depositPence: number | null;
  termMonths: number | null;
  monthlyBudgetPence: number | null;
  employmentStatus: string | null;
  annualIncomePence: number | null;
  warrantyMonths: number | null;
  warrantyLevel: string | null;
  expiresAt: string;
  createdAt: string;
  recipientCount?: number;
  responseCount?: number;
  recipientId?: string;
  recipientStatus?: string;
  headline?: string | null;
  message?: string | null;
  productName?: string | null;
  indicativePricePence?: number | null;
  representativeApr?: number | null;
  responseTermMonths?: number | null;
  responses?: ServiceLeadResponse[];
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

/** Parse GBP entered by a provider exactly into integer pence.
 * Whole-job quotes must be £1–£50,000. No exponent, negative, sub-penny,
 * empty or locale-ambiguous values are accepted.
 */
/** Compare only unexpired ACTIVE service quotes. Invalid expiry dates fail closed.
 * The accepted quote remains separately visible while payment is pending.
 */
export function isServiceQuoteSelectable(
  quote: Pick<ServiceQuote, 'status' | 'validUntil'>,
  now = Date.now(),
): boolean {
  if (quote.status !== 'ACTIVE') return false;
  if (!quote.validUntil) return true;
  const expiry = Date.parse(quote.validUntil);
  return Number.isFinite(expiry) && expiry > now;
}

export function comparableServiceQuotes(
  quotes: readonly ServiceQuote[] | null | undefined,
  now = Date.now(),
): ServiceQuote[] {
  return (quotes ?? []).filter(quote => isServiceQuoteSelectable(quote, now))
    .sort((a, b) => a.amountPence - b.amountPence || a.id.localeCompare(b.id));
}

export function parseServiceQuotePence(input: string): number | null {
  const value = input.trim();
  if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(value)) return null;
  const [pounds, fractional = ''] = value.split('.');
  const pence = Number(pounds) * 100 + Number(fractional.padEnd(2, '0'));
  return Number.isSafeInteger(pence) && pence >= 100 && pence <= 5_000_000 ? pence : null;
}

/**
 * Checkout may return either a real Stripe payment URL or the current job URL
 * after Stripe has already reported an earlier session as paid. This route
 * classifier does NOT prove payment: callers must re-fetch backend status.
 */
export function classifyServiceCheckoutTarget(
  value: string,
  jobId: string,
): 'STRIPE_CHECKOUT' | 'JOB_RETURN' | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (url.hostname === 'checkout.stripe.com') return 'STRIPE_CHECKOUT';
    if ((url.hostname === 'www.carmazium.com' || url.hostname === 'carmazium.com')
      && url.pathname === `/services/jobs/${encodeURIComponent(jobId)}`
      && url.searchParams.get('paid') === '1') return 'JOB_RETURN';
  } catch { /* An untrusted or malformed URL must never be opened. */ }
  return null;
}

/** Human-readable server payment state. A browser return URL is not evidence. */
export function servicePaymentStatusText(
  status: ServicePayment['status'] | null | undefined,
  refundStatus?: ServicePayment['stripeRefundStatus'],
): string {
  if (refundStatus === 'failed') {
    return 'Refund failed. CarMazium must review the payment. Recorded amounts do not confirm receipt of the refund.';
  }
  switch (status) {
    case 'PENDING': return 'Payment is not yet confirmed. If you just paid, allow Stripe confirmation to arrive before trying another payment.';
    case 'PAID': return 'Customer payment is confirmed by CarMazium. Provider payout remains pending completion confirmation or the applicable release process.';
    case 'RELEASED': return 'CarMazium recorded payment release. Bank delivery is unconfirmed.';
    case 'REFUNDED': return 'This service payment has been recorded as refunded. Check your original payment method for receipt.';
    case 'FAILED': return 'Payment could not be confirmed. Check the latest job status or contact CarMazium before retrying.';
    default: return 'Payment status is unavailable. Refresh the job or contact CarMazium before relying on payment confirmation.';
  }
}

/** Read-only financial evidence from the saved service payment row.
 * Never derive a fresh price or display an inconsistent payment breakdown.
 */
export function servicePaymentEvidence(
  payment: Pick<ServicePayment, 'grossPence' | 'platformFeePence' | 'contractorPence' | 'refundAmountPence' | 'customerPricing'> | null | undefined,
  agreedAmountPence: number | null | undefined,
): { grossPence: number; refundPence: number; customerServiceChargePence?: number; netServicePence: number; platformFeePence: number; contractorPence: number } | null {
  if (!payment || typeof agreedAmountPence !== 'number' || !Number.isSafeInteger(agreedAmountPence)) return null;
  const { grossPence, platformFeePence, contractorPence } = payment;
  const refundPence = payment.refundAmountPence ?? 0;
  if (![grossPence, platformFeePence, contractorPence, refundPence].every(Number.isSafeInteger)) return null;
  if (grossPence < 0 || grossPence !== agreedAmountPence || refundPence < 0 || refundPence > grossPence) return null;
  if (payment.customerPricing !== undefined) {
    if (!payment.customerPricing || refundPence !== 0 || grossPence > 2147483647) return null;
    const { supplierPricePence: service, customerServiceChargePence: charge } = payment.customerPricing;
    if (!Number.isSafeInteger(service) || service < 1 || service > grossPence || !Number.isSafeInteger(charge) ||
        charge !== Math.floor((service * 3 + 50) / 100) || service + charge !== grossPence ||
        platformFeePence !== Math.floor((service * 9 + 50) / 100) || contractorPence !== service - platformFeePence) return null;
    return { grossPence, refundPence, customerServiceChargePence: charge, netServicePence: service, platformFeePence, contractorPence };
  }
  // Admin-confirmed partial refunds recompute the 9%/91% split on the
  // remaining service amount, while grossPence stays the original card charge.
  const netServicePence = grossPence - refundPence;
  if (platformFeePence !== Math.round(netServicePence * 0.09)) return null;
  if (contractorPence !== netServicePence - platformFeePence) return null;
  return { grossPence, refundPence, netServicePence, platformFeePence, contractorPence };
}

/** Read-only review deadline: the hourly backend task may settle after this
 * instant. A DISPUTED, invalid or already paid-out job has no active timer. */
export function serviceCompletionReview(
  job: Pick<ServiceJob, 'status' | 'startedAt' | 'completedAt' | 'confirmedAt' | 'payment'>,
  now = Date.now(),
): { dueAt: string; elapsed: boolean } | null {
  if (job.status !== 'COMPLETED' || job.confirmedAt || job.payment?.status !== 'PAID'
    || !job.startedAt || !job.completedAt) return null;
  const start = Date.parse(job.startedAt);
  const completed = Date.parse(job.completedAt);
  if (!Number.isFinite(start) || !Number.isFinite(completed) || completed < start) return null;
  const due = completed + 48 * 3_600_000;
  if (!Number.isFinite(due)) return null;
  return { dueAt: new Date(due).toISOString(), elapsed: now >= due };
}

export const formatPence = (p: number) =>
  `£${(p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function getServiceSettings(): Promise<ServiceMarketplaceSettings> {
  const r = await apiClient<{ data: ServiceMarketplaceSettings }>('/services/settings');
  return r.data;
}

// Paid jobs: Delivery + Inspection
export interface CreateJobInput {
  serviceType: ServiceType;
  isRecovery?: boolean;
  title: string;
  description?: string;
  pickupPostcode?: string;
  pickupAddress?: string;
  deliveryPostcode?: string;
  deliveryAddress?: string;
  servicePostcode?: string;
  serviceAddress?: string;
  requestedFor?: string;
  vehicles: JobVehicle[];
}

export async function createJob(input: CreateJobInput): Promise<ServiceJob> {
  const r = await apiClient<{ data: ServiceJob }>('/services/jobs', { method: 'POST', body: JSON.stringify(input) });
  return r.data;
}
export type PurchaseDeliverySource =
  | { offerId: string; auctionId?: never }
  | { auctionId: string; offerId?: never };

export async function createJobFromPurchase(input: PurchaseDeliverySource & {
  deliveryPostcode: string;
  deliveryAddress?: string;
  requestedFor?: string;
}): Promise<ServiceJob> {
  const r = await apiClient<{ data: ServiceJob }>('/services/jobs/from-purchase', { method: 'POST', body: JSON.stringify(input) });
  return r.data;
}
export async function createInspectionFromAuction(input: {
  auctionId: string;
  servicePostcode?: string;
  serviceAddress?: string;
  requestedFor?: string;
}): Promise<ServiceJob> {
  const r = await apiClient<{ data: ServiceJob }>('/services/jobs/inspection/from-auction', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return r.data;
}

export async function getMyJobsPage(cursor?: string, limit = 20): Promise<CursorPage<ServiceJob>> {
  const q = new URLSearchParams({ limit: String(limit) });
  if (cursor) q.set('cursor', cursor);
  const r = await apiClient<{ data: CursorPage<ServiceJob> }>(`/services/jobs/my?${q.toString()}`);
  return r.data;
}
export async function getMyJobs(): Promise<ServiceJob[]> {
  return (await getMyJobsPage()).items;
}
export async function getJob(id: string): Promise<ServiceJob> {
  const r = await apiClient<{ data: ServiceJob }>(`/services/jobs/${id}`); return r.data;
}
export async function cancelJob(id: string, reason?: string): Promise<void> {
  await apiClient(`/services/jobs/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
}
export async function acceptQuote(jobId: string, quoteId: string): Promise<string> {
  const r = await apiClient<{ data: { checkoutUrl: string } }>(`/services/jobs/${jobId}/quotes/${quoteId}/accept`, { method: 'POST' });
  return r.data.checkoutUrl;
}
export async function confirmCompletion(id: string): Promise<void> { await apiClient(`/services/jobs/${id}/confirm`, { method: 'POST' }); }
export async function disputeJob(id: string, reason?: string): Promise<void> {
  await apiClient(`/services/jobs/${id}/dispute`, { method: 'POST', body: JSON.stringify({ reason }) });
}
export async function createServiceReview(
  id: string,
  input: { rating: number; comment?: string },
): Promise<ServiceReview> {
  const r = await apiClient<{ data: ServiceReview }>(`/services/jobs/${id}/review`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return r.data;
}

// Provider capabilities + paid-job work
export async function applyCapability(input: { serviceType: ServiceType; businessName?: string; phone?: string; serviceArea?: string }): Promise<ContractorCapability> {
  const r = await apiClient<{ data: ContractorCapability }>('/services/capabilities', { method: 'POST', body: JSON.stringify(input) }); return r.data;
}
export async function getMyCapabilities(): Promise<MyCapabilities> {
  const r = await apiClient<{ data: MyCapabilities }>('/services/capabilities/my'); return r.data;
}
export interface LeadMatchingInput {
  leadNationwide: boolean;
  leadPostcodeAreas?: string[];
  leadMinVehicleValuePence?: number;
  leadMaxVehicleValuePence?: number;
  leadMinVehicleYear?: number;
  leadMaxVehicleMileage?: number;
  leadMinAnnualIncomePence?: number;
  leadFinanceTermMinMonths?: number;
  leadFinanceTermMaxMonths?: number;
  leadWarrantyLevels?: string[];
  leadWarrantyMinMonths?: number;
  leadWarrantyMaxMonths?: number;
}
export interface JobMatchingInput {
  jobNationwide: boolean;
  jobPostcodeAreas?: string[];
}
export async function updateJobMatching(id: string, input: JobMatchingInput): Promise<ContractorCapability> {
  const r = await apiClient<{ data: ContractorCapability }>(`/services/capabilities/${id}/job-matching`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return r.data;
}

export async function updateLeadMatching(id: string, input: LeadMatchingInput): Promise<ContractorCapability> {
  const r = await apiClient<{ data: ContractorCapability }>(`/services/capabilities/${id}/lead-matching`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return r.data;
}
export async function getJobFeedPage(
  serviceType?: ServiceType,
  cursor?: string,
  limit = 20,
): Promise<CursorPage<ServiceJob>> {
  const q = new URLSearchParams({ limit: String(limit) });
  if (serviceType) q.set('serviceType', serviceType);
  if (cursor) q.set('cursor', cursor);
  const r = await apiClient<{ data: CursorPage<ServiceJob> }>(`/services/jobs/feed?${q.toString()}`);
  return r.data;
}
export async function getJobFeed(serviceType?: ServiceType): Promise<ServiceJob[]> {
  return (await getJobFeedPage(serviceType)).items;
}
export async function getAssignedJobsPage(cursor?: string, limit = 20, serviceType?: ServiceType): Promise<CursorPage<ServiceJob>> {
  const q = new URLSearchParams({ limit: String(limit) });
  if (serviceType) q.set('serviceType', serviceType);
  if (cursor) q.set('cursor', cursor);
  const r = await apiClient<{ data: CursorPage<ServiceJob> }>(`/services/jobs/assigned?${q.toString()}`);
  return r.data;
}
export async function getAssignedJobs(): Promise<ServiceJob[]> {
  return (await getAssignedJobsPage()).items;
}
export async function upsertQuote(jobId: string, input: { amountPence: number; message?: string; validUntil?: string }): Promise<ServiceQuote> {
  const r = await apiClient<{ data: ServiceQuote }>(`/services/jobs/${jobId}/quote`, { method: 'PUT', body: JSON.stringify(input) }); return r.data;
}
export async function withdrawQuote(jobId: string): Promise<void> { await apiClient(`/services/jobs/${jobId}/quote`, { method: 'DELETE' }); }
export async function startJob(id: string): Promise<void> { await apiClient(`/services/jobs/${id}/start`, { method: 'POST' }); }
export async function completeJob(
  id: string,
  input?: { inspectionOutcome?: 'PASS' | 'FAULTS_FOUND'; inspectionSummary?: string; completionCode?: string; completionSummary?: string; completionEvidenceIds?: string[] },
): Promise<void> {
  await apiClient(`/services/jobs/${id}/complete`, {
    method: 'POST',
    body: JSON.stringify(input ?? {}),
  });
}

// Enquiries: Finance + Warranty. No CarMazium payment is created.
export interface CreateServiceLeadInput {
  serviceType: 'FINANCE' | 'WARRANTY';
  listingId?: string;
  vehicleRegistration?: string;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleYear?: number;
  vehicleMileage?: number;
  vehicleValuePence?: number;
  phone?: string;
  postcode?: string;
  summary?: string;
  depositPence?: number;
  termMonths?: number;
  monthlyBudgetPence?: number;
  employmentStatus?: string;
  annualIncomePence?: number;
  warrantyMonths?: number;
  warrantyLevel?: string;
  consentToProviderContact: boolean;
  requireMatchedProvider?: boolean;
}
export async function createServiceLead(input: CreateServiceLeadInput): Promise<ServiceLead> {
  const r = await apiClient<{ data: ServiceLead }>('/services/leads', { method: 'POST', body: JSON.stringify(input) }); return r.data;
}
export async function getMyServiceLeadsPage(cursor?: string, limit = 20): Promise<CursorPage<ServiceLead>> {
  const q = new URLSearchParams({ limit: String(limit) });
  if (cursor) q.set('cursor', cursor);
  const r = await apiClient<{ data: CursorPage<ServiceLead> }>(`/services/leads/my?${q.toString()}`);
  return r.data;
}
export async function getMyServiceLeads(): Promise<ServiceLead[]> {
  return (await getMyServiceLeadsPage()).items;
}
export async function getServiceLead(id: string): Promise<ServiceLead> {
  const r = await apiClient<{ data: ServiceLead }>(`/services/leads/${id}`); return r.data;
}
export async function closeServiceLead(id: string): Promise<ServiceLead> {
  const r = await apiClient<{ data: ServiceLead }>(`/services/leads/${id}/close`, { method: 'POST' }); return r.data;
}
export async function getLeadInboxPage(
  serviceType?: 'FINANCE' | 'WARRANTY',
  cursor?: string,
  limit = 20,
): Promise<CursorPage<ServiceLead>> {
  const q = new URLSearchParams({ limit: String(limit) });
  if (serviceType) q.set('serviceType', serviceType);
  if (cursor) q.set('cursor', cursor);
  const r = await apiClient<{ data: CursorPage<ServiceLead> }>(`/services/leads/inbox?${q.toString()}`);
  return r.data;
}
export async function getLeadInbox(serviceType?: 'FINANCE' | 'WARRANTY'): Promise<ServiceLead[]> {
  return (await getLeadInboxPage(serviceType)).items;
}
export async function getProviderServiceLead(id: string): Promise<ServiceLead> {
  const r = await apiClient<{ data: ServiceLead }>(`/services/leads/inbox/${id}`); return r.data;
}
type LeadResponseCommon = {
  headline: string;
  message: string;
  productName?: string;
  indicativePricePence?: number;
};
export type FinanceLeadResponseInput = LeadResponseCommon & {
  representativeApr?: number;
  termMonths?: number;
};
export type WarrantyLeadResponseInput = LeadResponseCommon & {
  representativeApr?: never;
  termMonths?: never;
};
export async function respondToServiceLead(
  id: string,
  input: FinanceLeadResponseInput | WarrantyLeadResponseInput,
): Promise<ServiceLeadResponse> {
  const r = await apiClient<{ data: ServiceLeadResponse }>(`/services/leads/${id}/respond`, { method: 'PUT', body: JSON.stringify(input) }); return r.data;
}

// Admin
export interface AdminCapabilityFilters {
  status?: CapabilityStatus;
  serviceType?: ServiceType;
  q?: string;
}
export async function adminGetCapabilities(
  input?: CapabilityStatus | AdminCapabilityFilters,
): Promise<ContractorCapability[]> {
  const filters = typeof input === 'string' ? { status: input } : (input ?? {});
  const q = new URLSearchParams();
  if (filters.status) q.set('status', filters.status);
  if (filters.serviceType) q.set('serviceType', filters.serviceType);
  if (filters.q?.trim()) q.set('q', filters.q.trim());
  const suffix = q.toString() ? `?${q.toString()}` : '';
  const r = await apiClient<{ data: ContractorCapability[] }>(`/admin/services/capabilities${suffix}`);
  return r.data;
}
export async function adminReviewCapability(id: string, input: { status: CapabilityStatus; reviewNote?: string }): Promise<ContractorCapability> {
  const r = await apiClient<{ data: ContractorCapability }>(`/admin/services/capabilities/${id}`, { method: 'PATCH', body: JSON.stringify(input) }); return r.data;
}
export interface AdminJobFilters {
  page?: number;
  limit?: number;
  status?: ServiceJobStatus;
  serviceType?: Extract<ServiceType, 'DELIVERY' | 'INSPECTION'>;
  q?: string;
}
export async function adminGetJobs(
  input?: ServiceJobStatus | AdminJobFilters,
): Promise<ServiceJob[]> {
  const filters = typeof input === 'string' ? { status: input } : (input ?? {});
  const q = new URLSearchParams();
  if (filters.page) q.set('page', String(filters.page));
  if (filters.limit) q.set('limit', String(filters.limit));
  if (filters.status) q.set('status', filters.status);
  if (filters.serviceType) q.set('serviceType', filters.serviceType);
  if (filters.q?.trim()) q.set('q', filters.q.trim());
  const suffix = q.toString() ? `?${q.toString()}` : '';
  const r = await apiClient<{ data: ServiceJob[] }>(`/admin/services/jobs${suffix}`);
  return r.data;
}
export async function adminGetDisputes(
  input?: Omit<AdminJobFilters, 'status'>,
): Promise<ServiceJob[]> {
  const q = new URLSearchParams();
  if (input?.page) q.set('page', String(input.page));
  if (input?.limit) q.set('limit', String(input.limit));
  if (input?.serviceType) q.set('serviceType', input.serviceType);
  if (input?.q?.trim()) q.set('q', input.q.trim());
  const suffix = q.toString() ? `?${q.toString()}` : '';
  const r = await apiClient<{ data: ServiceJob[] }>(`/admin/services/disputes${suffix}`);
  return r.data;
}
/** Compatibility wrapper: all admin dispute settlement goes through the authoritative operations route. */
export async function adminResolveDispute(id: string, input: { outcome: 'RELEASE' | 'REFUND' | 'PARTIAL_REFUND'; note?: string; refundAmountPence?: number }): Promise<void> {
  await apiClient(`/admin/services/operations/jobs/${id}/resolve`, { method: 'POST', body: JSON.stringify(input) });
}
export async function adminRematchServiceLead(id: string): Promise<{ added: number; recipientCount: number; recipientLimit: number }> {
  const r = await apiClient<{ data: { added: number; recipientCount: number; recipientLimit: number } }>(`/admin/services/leads/${id}/rematch`, { method: 'POST' });
  return r.data;
}
export async function adminGetServiceLeads(
  serviceType?: 'FINANCE' | 'WARRANTY',
  status?: ServiceLeadStatus,
  query?: string,
): Promise<ServiceLead[]> {
  const q = new URLSearchParams();
  if (serviceType) q.set('serviceType', serviceType);
  if (status) q.set('status', status);
  if (query?.trim()) q.set('q', query.trim());
  const suffix = q.toString() ? `?${q.toString()}` : '';
  const r = await apiClient<{ data: ServiceLead[] }>(`/admin/services/leads${suffix}`); return r.data;
}

export async function requestServiceJobChange(id: string, input: ServiceJobChange): Promise<void> {
  await apiClient(`/services/jobs/${encodeURIComponent(id)}/change-request`, { method: 'POST', body: JSON.stringify(input) });
}
export async function acceptServiceReschedule(id: string): Promise<void> {
  await apiClient(`/services/jobs/${encodeURIComponent(id)}/reschedule/accept`, { method: 'POST' });
}
export async function addServiceCaseNote(id: string, note: string): Promise<void> {
  await apiClient(`/services/operations/jobs/${encodeURIComponent(id)}/case-note`, { method: 'POST', body: JSON.stringify({ note }) });
}
export async function uploadServiceCaseEvidence(id: string, body: FormData): Promise<void> {
  await apiClient(`/services/operations/jobs/${encodeURIComponent(id)}/evidence`, { method: 'POST', body });
}

export interface WarrantyListing {
  id: string;
  title: string;
  slug: string;
  vehicleRegistration: string | null;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleYear: number | null;
  vehicleMileage: number | null;
  vehicleValuePence: number;
}
export type WarrantyAvailabilityInput = Pick<CreateServiceLeadInput,
  'listingId' | 'vehicleRegistration' | 'vehicleMake' | 'vehicleModel' |
  'vehicleYear' | 'vehicleMileage' | 'vehicleValuePence' | 'postcode' |
  'warrantyMonths' | 'warrantyLevel'>;

export async function getWarrantyListing(id: string): Promise<WarrantyListing> {
  const r = await apiClient<{ data: WarrantyListing }>(`/services/warranty/listing/${encodeURIComponent(id)}`);
  return r.data;
}
export async function checkWarrantyAvailability(input: WarrantyAvailabilityInput): Promise<{ available: boolean; providerCount: number }> {
  const query = new URLSearchParams();
  Object.entries(input).forEach(([key, value]) => {
    if (value !== undefined && value !== '') query.set(key, String(value));
  });
  const r = await apiClient<{ data: { available: boolean; providerCount: number } }>(`/services/warranty/availability?${query}`, { cache: 'no-store' });
  return r.data;
}
