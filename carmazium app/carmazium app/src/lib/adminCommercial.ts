/** Read-only report parity with src/app/dashboard/admin/commercial/page.tsx. */
export type CommercialReport = {
  fromDay: string;
  toDay: string;
  previousFrom: string;
  previousTo: string;
  generatedAt: string;
  current: Record<string, number>;
  previous: Record<string, number>;
  snapshot: Record<string, number>;
  limitations: string[];
};

export const commercialLabels: Record<string, string> = {
  newAccounts: 'New accounts',
  uniqueBidders: 'Unique bidding accounts',
  ownerRelatedBidders: 'Owner-related bidding accounts',
  otherBiddingAccounts: 'Other bidding accounts (classification pending)',
  ownerRelatedWaivedCommissions: 'Owner-related waived commissions',
  blockedInvalidEmailAddresses: 'Confirmed invalid email addresses blocked',
  senderAuthorisationFailures: 'Sender-authorisation delivery failures',
  deliveryMonitorErrors: 'Email delivery monitors requiring attention',
  zeroBidderAuctions: 'Auctions with no bidders',
  oneBidderAuctions: 'Auctions with one bidder',
  competitiveAuctions: 'Auctions with multiple bidders',
  auctionWins: 'Recorded auction wins',
  expiredProvisionalOffers: 'Expired provisional offers',
  handoverApprovals: 'Approved handovers',
  paidCommissionCount: 'Paid auction commissions',
  paidCommissionGBP: 'Auction commission receipts',
  waivedCommissionCount: 'Explicitly waived commissions',
  unclassifiedZeroCommissionCount: 'Other zero-value commissions',
  retailFeesGBP: 'Retail advertising receipts',
  hpiRevenueGBP: 'HPI receipts',
  verificationFeesGBP: 'Verification receipts',
  recordedSellerBonusesGBP: 'Recorded seller bonus expenditure',
  manuallyConfirmedBonuses: 'Manually confirmed bonuses',
  serviceFeesGBP: 'Recorded service platform fees',
  failedPaymentRecords: 'Failed payment records',
  pendingPaymentRecords: 'Pending payment records',
  accounts: 'Active accounts',
  emailVerifiedAccounts: 'Email-verified accounts',
  registeredDealers: 'Registered dealer profiles',
  verifiedDealers: 'Verified dealer profiles',
  dealerRoleMismatches: 'Verified dealers with permission mismatches',
  activeRetailListings: 'Active retail listings',
  activeAuctionListings: 'Active auctions',
  unlimitedPurchaseExemptions: 'Unlimited purchase exemptions',
};

export function isCommercialDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Same 1–366 inclusive day limit as the backend's London reporting range. */
export function commercialPeriodError(from: string, to: string): string | null {
  if (!isCommercialDay(from) || !isCommercialDay(to)) return 'Enter valid dates as YYYY-MM-DD.';
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  return days >= 1 && days <= 366 ? null : 'Choose a range between 1 and 366 days.';
}

export function commercialMonthRange(month: string): { from: string; to: string } | null {
  if (!/^\d{4}-\d{2}$/.test(month) || !isCommercialDay(month + '-01')) return null;
  const [year, number] = month.split('-').map(Number);
  const end = new Date(month + '-01T00:00:00.000Z');
  end.setUTCFullYear(year, number, 0);
  return { from: month + '-01', to: end.toISOString().slice(0, 10) };
}

export function commercialToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)?.value).join('-');
}

function numericRecord(value: unknown): value is Record<string, number> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every(n => typeof n === 'number' && Number.isFinite(n));
}

export function readCommercialReport(value: unknown): CommercialReport {
  const report = value as CommercialReport | null;
  if (!report || !isCommercialDay(report.fromDay) || !isCommercialDay(report.toDay) ||
      !isCommercialDay(report.previousFrom) || !isCommercialDay(report.previousTo) ||
      typeof report.generatedAt !== 'string' || !Number.isFinite(Date.parse(report.generatedAt)) ||
      !numericRecord(report.current) || !numericRecord(report.previous) || !numericRecord(report.snapshot) ||
      !Array.isArray(report.limitations) || !report.limitations.every(s => typeof s === 'string')) {
    throw new Error('The report response is incomplete. Please reload the report.');
  }
  return report;
}

export function formatCommercialValue(key: string, value: number): string {
  return key.endsWith('GBP')
    ? new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(value)
    : value.toLocaleString('en-GB');
}

export function commercialCsv(report: CommercialReport): string {
  const rows = [
    ['Metric', 'Current period', 'Comparison period'],
    ...Object.entries(report.current).map(([key, value]) => [
      commercialLabels[key] || key, String(value), String(report.previous[key] ?? ''),
    ]),
    ['Period', `${report.fromDay} to ${report.toDay}`, `${report.previousFrom} to ${report.previousTo}`],
    ['Snapshot captured', report.generatedAt, ''],
    ...Object.entries(report.snapshot).map(([key, value]) => [commercialLabels[key] || key, String(value), '']),
    ...report.limitations.map(value => ['Limitation', value, '']),
  ];
  return rows.map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(',')).join('\r\n');
}
