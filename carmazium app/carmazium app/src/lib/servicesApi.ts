import { apiClient } from './apiClient';

/** Display only: never rewrite the saved address or immutable quotation. */
export function formatServiceAddress(address?: string | null, postcode?: string | null): string {
  const text = address?.trim() || '';
  const code = postcode?.trim() || '';
  if (!text) return code;
  if (!code) return text;
  const compact = (value: string) => value.replace(/\s/g, '').toUpperCase();
  const existing = text.match(/\b(?:[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}|GIR\s*0AA)\b/gi) || [];
  return existing.some(value => compact(value) === compact(code)) ? text : text + ', ' + code;
}

export type ServiceType = 'DELIVERY' | 'INSPECTION' | 'FINANCE' | 'WARRANTY';
export type CapabilityStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export const SERVICE_LABELS: Record<ServiceType, string> = {
  DELIVERY: 'Delivery & Recovery',
  INSPECTION: 'Vehicle Inspections',
  FINANCE: 'Vehicle Finance',
  WARRANTY: 'Warranty Providers',
};

export interface ContractorCapability {
  id: string;
  contractorId: string;
  serviceType: ServiceType;
  status: CapabilityStatus;
  appliedAt: string;
  reviewedAt: string | null;
  reviewNote: string | null;
  verificationStatus: string;
  verificationCompletedAt: string | null;
  verificationExpiresAt: string | null;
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
}

export interface MyCapabilities {
  profile: {
    id: string;
    businessName: string | null;
    phone: string | null;
    serviceArea: string | null;
  } | null;
  capabilities: ContractorCapability[];
  stripeConnect: { connected: boolean; complete: boolean };
}

export interface TradeTeamPermission {
  id: string;
  dealerProfileId: string;
  staffUserId: string | null;
  email: string;
  deliveryEnabled: boolean;
  inspectionEnabled: boolean;
  canView: boolean;
  canChat: boolean;
  canQuote: boolean;
  canManage: boolean;
  canComplete: boolean;
}

export type TradeTeamPermissionInput = {
  email: string;
  deliveryEnabled: boolean;
  inspectionEnabled: boolean;
  canView: boolean;
  canChat: boolean;
  canQuote: boolean;
  canManage: boolean;
  canComplete: boolean;
};

export interface PartnerTeam {
  dealerProfileId: string;
  companyName: string;
  stripeConnect: { connected: boolean; complete: boolean };
  capabilities: ContractorCapability[];
  permissions: TradeTeamPermission[];
  payoutPolicy: string;
}

export interface PartnerProfile {
  id: string;
  role: string;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  dealerProfile?: {
    financeOffered?: boolean;
    warrantyOffered?: boolean;
    deliveryServicesEnabled?: boolean;
    inspectionServicesEnabled?: boolean;
    id?: string;
    companyName?: string | null;
    phone?: string | null;
    businessAddress?: string | null;
    isVerified?: boolean;
    kyc?: { status?: string | null } | null;
  } | null;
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

export type ServiceJobStatus =
  | 'OPEN' | 'ACCEPTED' | 'PAID' | 'IN_PROGRESS' | 'COMPLETED' | 'RELEASED'
  | 'CANCELLED' | 'EXPIRED' | 'DISPUTED';

export type ServiceQuoteStatus =
  | 'ACTIVE' | 'ACCEPTED' | 'DECLINED' | 'WITHDRAWN' | 'EXPIRED';

export type ServiceLeadStatus = 'OPEN' | 'CLOSED' | 'CANCELLED' | 'EXPIRED';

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

export interface ServiceMarketplaceSettings {
  platformFeeRate: number;
  providerShareRate: number;
  acceptedPaymentTimeoutMinutes: number;
  /** Backend emergency switches; false means no new requests are accepted. */
  availability?: Partial<Record<'DELIVERY' | 'INSPECTION' | 'FINANCE' | 'WARRANTY', boolean>>;
}

export interface JobVehicle {
  id?: string;
  registration?: string | null;
  make?: string | null;
  model?: string | null;
  year?: number | null;
  notes?: string | null;
  listingId?: string | null;
}

export interface ContractorSummary {
  id: string;
  businessName: string | null;
  phone?: string | null;
  rating: number;
  totalReviews: number;
  serviceArea: string | null;
  user: {
    firstName: string | null;
    lastName?: string | null;
    email?: string;
    phone?: string | null;
  };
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
  status: 'PENDING' | 'PAID' | 'RELEASED' | 'REFUNDED' | 'FAILED';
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
  requiresCustomerConfirmation?: boolean;
  directBooking?: boolean;
  directBookingStatus?: 'AWAITING_PROVIDER' | 'AWAITING_PAYMENT';
  requiresCompletionProof?: boolean;
  customerPermissions?: { canBook: boolean; canPay: boolean };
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
  customer?: {
    id: string;
    firstName: string | null;
    lastName?: string | null;
    email?: string;
    phone?: string | null;
  } | null;
  contractor?: ContractorSummary | null;
  quotes?: ServiceQuote[];
  payment?: ServicePayment | null;
  review?: ServiceReview | null;
  canReview?: boolean;
  eligibleProviderCount?: number | null;
  _count?: { quotes: number; vehicles?: number };
  viewerRole?: 'customer' | 'contractor' | 'admin' | 'bidder';
  /** Server-computed permission; viewable accepted work does not imply new quote eligibility. */
  canQuote?: boolean;
  canWithdrawQuote?: boolean;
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
  `£${(p / 100).toLocaleString('en-GB', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export async function getPartnerProfile(): Promise<PartnerProfile> {
  const r = await apiClient<{ success: boolean; data: PartnerProfile }>('/users/me');
  return r.data;
}

export async function elevateToPartner(): Promise<void> {
  await apiClient('/users/elevate', {
    method: 'POST',
    body: JSON.stringify({ newRole: 'DEALER' }),
  });
}

export async function savePartnerBusiness(input: {
  companyName: string;
  phone?: string;
  businessAddress?: string;
}): Promise<void> {
  await apiClient('/users/dealer-profile', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

/** One authoritative provider opt-in, used by TradeXchange (not generic account settings). */
export async function updatePartnerServicePreference(
  key: 'deliveryServicesEnabled' | 'inspectionServicesEnabled', enabled: boolean,
): Promise<void> {
  await apiClient('/users/dealer-profile', { method: 'PATCH', body: JSON.stringify({ [key]: enabled }) });
}

export async function getPartnerTeam(): Promise<PartnerTeam> {
  const r = await apiClient<{ data: PartnerTeam }>('/services/team');
  return r.data;
}

export async function updatePartnerTeamPermissions(input: TradeTeamPermissionInput): Promise<TradeTeamPermission> {
  const r = await apiClient<{ data: TradeTeamPermission }>('/services/team/permissions', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return r.data;
}

export async function getMyCapabilities(): Promise<MyCapabilities> {
  const r = await apiClient<{ data: MyCapabilities }>('/services/capabilities/my');
  return r.data;
}

export async function applyPartnerCapability(serviceType: ServiceType): Promise<ContractorCapability> {
  const r = await apiClient<{ data: ContractorCapability }>(`/services/team/capabilities/${serviceType}`, {
    method: 'POST',
  });
  return r.data;
}

export async function updateJobMatching(
  id: string,
  input: JobMatchingInput,
): Promise<ContractorCapability> {
  const r = await apiClient<{ data: ContractorCapability }>(
    `/services/capabilities/${id}/job-matching`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
  return r.data;
}

export async function updateLeadMatching(
  id: string,
  input: LeadMatchingInput,
): Promise<ContractorCapability> {
  const r = await apiClient<{ data: ContractorCapability }>(
    `/services/capabilities/${id}/lead-matching`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
  return r.data;
}

export async function createStripeConnectOnboarding(): Promise<string> {
  const r = await apiClient<{ data?: { url: string }; url?: string }>(
    '/users/stripe-connect/onboard',
    {
      method: 'POST',
      body: JSON.stringify({
        returnUrl: 'https://www.carmazium.com/dashboard/partner?stripe=done',
        refreshUrl: 'https://www.carmazium.com/dashboard/partner',
      }),
    },
  );
  const url = r.data?.url ?? r.url;
  if (!url) throw new Error('Stripe did not return an onboarding link');
  return url;
}
export async function getServiceSettings(): Promise<ServiceMarketplaceSettings> {
  const r = await apiClient<{ data: ServiceMarketplaceSettings }>('/services/settings');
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

export async function getMyServiceJobsPage(
  cursor?: string,
  limit = 20,
): Promise<CursorPage<ServiceJob>> {
  const query = [
    `limit=${encodeURIComponent(String(limit))}`,
    cursor ? `cursor=${encodeURIComponent(cursor)}` : null,
  ].filter(Boolean).join('&');
  const r = await apiClient<{ data: CursorPage<ServiceJob> }>(`/services/jobs/my?${query}`);
  return r.data;
}

export async function getCustomerServiceJob(id: string): Promise<ServiceJob> {
  const r = await apiClient<{ data: ServiceJob }>(`/services/jobs/${id}`);
  return r.data;
}

export async function acceptCustomerQuote(jobId: string, quoteId: string): Promise<string> {
  const r = await apiClient<{ data: { checkoutUrl: string } }>(
    `/services/jobs/${jobId}/quotes/${quoteId}/accept`,
    { method: 'POST' },
  );
  return r.data.checkoutUrl;
}

export async function cancelCustomerServiceJob(id: string, reason?: string): Promise<void> {
  await apiClient(`/services/jobs/${id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function confirmCustomerServiceJob(id: string): Promise<void> {
  await apiClient(`/services/jobs/${id}/confirm`, { method: 'POST' });
}

export async function disputeCustomerServiceJob(id: string, reason?: string): Promise<void> {
  await apiClient(`/services/jobs/${id}/dispute`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function createCustomerServiceReview(
  id: string,
  input: { rating: number; comment?: string },
): Promise<ServiceReview> {
  const r = await apiClient<{ data: ServiceReview }>(`/services/jobs/${id}/review`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return r.data;
}

export async function getJobFeedPage(
  serviceType?: ServiceType,
  cursor?: string,
  limit = 20,
): Promise<CursorPage<ServiceJob>> {
  const query = [
    `limit=${encodeURIComponent(String(limit))}`,
    serviceType ? `serviceType=${encodeURIComponent(serviceType)}` : null,
    cursor ? `cursor=${encodeURIComponent(cursor)}` : null,
  ].filter(Boolean).join('&');
  const r = await apiClient<{ data: CursorPage<ServiceJob> }>(`/services/jobs/feed?${query}`);
  return r.data;
}

export async function getAssignedJobsPage(
  cursor?: string,
  limit = 20,
  serviceType?: ServiceType,
): Promise<CursorPage<ServiceJob>> {
  const query = [
    `limit=${encodeURIComponent(String(limit))}`,
    serviceType ? `serviceType=${encodeURIComponent(serviceType)}` : null,
    cursor ? `cursor=${encodeURIComponent(cursor)}` : null,
  ].filter(Boolean).join('&');
  const r = await apiClient<{ data: CursorPage<ServiceJob> }>(`/services/jobs/assigned?${query}`);
  return r.data;
}

export async function getProviderJob(id: string): Promise<ServiceJob> {
  const r = await apiClient<{ data: ServiceJob }>(`/services/jobs/${id}`);
  return r.data;
}

export async function upsertProviderQuote(
  jobId: string,
  input: { amountPence: number; message?: string; validUntil?: string },
): Promise<ServiceQuote> {
  const r = await apiClient<{ data: ServiceQuote }>(`/services/jobs/${jobId}/quote`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return r.data;
}

export async function withdrawProviderQuote(jobId: string): Promise<void> {
  await apiClient(`/services/jobs/${jobId}/quote`, { method: 'DELETE' });
}

export async function startProviderJob(id: string): Promise<void> {
  await apiClient(`/services/jobs/${id}/start`, { method: 'POST' });
}

export async function completeProviderJob(
  id: string,
  input?: { inspectionOutcome?: 'PASS' | 'FAULTS_FOUND'; inspectionSummary?: string; completionCode?: string; completionSummary?: string; completionEvidenceIds?: string[] },
): Promise<void> {
  await apiClient(`/services/jobs/${id}/complete`, {
    method: 'POST',
    body: JSON.stringify(input ?? {}),
  });
}
export async function getProviderLeadInboxPage(
  serviceType?: 'FINANCE' | 'WARRANTY',
  cursor?: string,
  limit = 20,
): Promise<CursorPage<ServiceLead>> {
  const query = [
    `limit=${encodeURIComponent(String(limit))}`,
    serviceType ? `serviceType=${encodeURIComponent(serviceType)}` : null,
    cursor ? `cursor=${encodeURIComponent(cursor)}` : null,
  ].filter(Boolean).join('&');
  const r = await apiClient<{ data: CursorPage<ServiceLead> }>(`/services/leads/inbox?${query}`);
  return r.data;
}

export async function getProviderServiceLead(id: string): Promise<ServiceLead> {
  const r = await apiClient<{ data: ServiceLead }>(`/services/leads/inbox/${id}`);
  return r.data;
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

export async function respondToProviderLead(
  id: string,
  input: FinanceLeadResponseInput | WarrantyLeadResponseInput,
): Promise<ServiceLeadResponse> {
  const r = await apiClient<{ data: ServiceLeadResponse }>(`/services/leads/${id}/respond`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return r.data;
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
