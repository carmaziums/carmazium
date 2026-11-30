import { PrismaService } from '../prisma/prisma.service';
import {
  londonTrafficRange,
  shiftIsoDate,
} from '../analytics/london-traffic-range';

export async function commercialPerformance(
  db: PrismaService,
  fromDay: string,
  toDay: string,
) {
  const { from, untilExclusive } = londonTrafficRange(fromDay, toDay);
  const days =
    Math.round((Date.parse(toDay) - Date.parse(fromDay)) / 86400000) + 1;
  const fullMonth =
    fromDay.slice(0, 7) === toDay.slice(0, 7) &&
    fromDay.endsWith('-01') &&
    shiftIsoDate(toDay, 1).endsWith('-01');
  const previousTo = shiftIsoDate(fromDay, -1);
  const previousFrom = fullMonth
    ? previousTo.slice(0, 7) + '-01'
    : shiftIsoDate(fromDay, -days);
  const prior = londonTrafficRange(previousFrom, previousTo);
  async function period(start: Date, end: Date) {
    const rows = await db.$queryRaw<Array<{ metrics: Record<string, number> }>>`
            WITH owner_accounts AS (SELECT DISTINCT "userId" FROM analytics_events
                WHERE type='owner_commercial_exemption_confirmed' AND payload->>'classification'='OWNER_RELATED_BUSINESS'),
            receipts AS (SELECT * FROM transactions WHERE "deletedAt" IS NULL
                AND "createdAt">=${start} AND "createdAt"<${end}),
            cycles AS (SELECT a.id, count(DISTINCT b."bidderId") AS bidders FROM auctions a
                LEFT JOIN bids b ON b."listingId"=a."listingId" AND b."timestamp">=a."startTime"
                    AND b."timestamp"<=a."endTime" AND b."deletedAt" IS NULL AND b."cancelledAt" IS NULL
                WHERE a."deletedAt" IS NULL AND a."startTime">=${start} AND a."startTime"<${end} GROUP BY a.id),
            rewards AS (SELECT * FROM auctions WHERE "manualPayoutConfirmedAt">=${start} AND "manualPayoutConfirmedAt"<${end}
                OR ("manualPayoutConfirmedAt" IS NULL AND "stripePayoutTransferId" LIKE 'tr_%'
                    AND "sellerBonusReleasedAt">=${start} AND "sellerBonusReleasedAt"<${end}))
            SELECT jsonb_build_object(
                'newAccounts',(SELECT count(*) FROM users WHERE "createdAt">=${start} AND "createdAt"<${end} AND "deletedAt" IS NULL),
                'uniqueBidders',(SELECT count(DISTINCT "bidderId") FROM bids WHERE "createdAt">=${start} AND "createdAt"<${end}
                    AND "deletedAt" IS NULL AND "cancelledAt" IS NULL),
                'ownerRelatedBidders',(SELECT count(DISTINCT "bidderId") FROM bids WHERE "createdAt">=${start} AND "createdAt"<${end}
                    AND "deletedAt" IS NULL AND "cancelledAt" IS NULL AND "bidderId" IN (SELECT "userId" FROM owner_accounts)),
                'otherBiddingAccounts',(SELECT count(DISTINCT "bidderId") FROM bids WHERE "createdAt">=${start} AND "createdAt"<${end}
                    AND "deletedAt" IS NULL AND "cancelledAt" IS NULL AND "bidderId" NOT IN (SELECT "userId" FROM owner_accounts WHERE "userId" IS NOT NULL)),
                'ownerRelatedWaivedCommissions',(SELECT count(*) FROM receipts WHERE type='COMMISSION' AND status='COMPLETED' AND amount=0
                    AND description LIKE 'Admin-granted free auction purchase (%' AND "userId" IN (SELECT "userId" FROM owner_accounts)),
                'zeroBidderAuctions',(SELECT count(*) FROM cycles WHERE bidders=0),
                'oneBidderAuctions',(SELECT count(*) FROM cycles WHERE bidders=1),
                'competitiveAuctions',(SELECT count(*) FROM cycles WHERE bidders>1),
                'auctionWins',(SELECT count(*) FROM auctions WHERE "wonAt">=${start} AND "wonAt"<${end} AND "winnerId" IS NOT NULL AND "deletedAt" IS NULL),
                'expiredProvisionalOffers',(SELECT count(*) FROM auctions WHERE "provisionalExpiredAt">=${start} AND "provisionalExpiredAt"<${end}),
                'handoverApprovals',(SELECT count(*) FROM auctions WHERE "sellerBonusReleasedAt">=${start} AND "sellerBonusReleasedAt"<${end}),
                'paidCommissionCount',(SELECT count(*) FROM receipts WHERE type='COMMISSION' AND status='COMPLETED' AND amount>0),
                'paidCommissionGBP',(SELECT coalesce(sum(amount),0) FROM receipts WHERE type='COMMISSION' AND status='COMPLETED' AND amount>0),
                'waivedCommissionCount',(SELECT count(*) FROM receipts WHERE type='COMMISSION' AND status='COMPLETED' AND amount=0
                    AND description LIKE 'Admin-granted free auction purchase (%'),
                'unclassifiedZeroCommissionCount',(SELECT count(*) FROM receipts WHERE type='COMMISSION' AND status='COMPLETED' AND amount=0
                    AND coalesce(description,'') NOT LIKE 'Admin-granted free auction purchase (%'),
                'retailFeesGBP',(SELECT coalesce(sum(amount),0) FROM receipts WHERE type='LISTING_FEE' AND status='COMPLETED'),
                'hpiRevenueGBP',(SELECT coalesce(sum(amount),0) FROM receipts WHERE type IN ('HPI_REPORT','HPI_REPORT_EMAIL') AND status='COMPLETED'),
                'verificationFeesGBP',(SELECT coalesce(sum(amount),0) FROM receipts WHERE type='KYC_VERIFICATION' AND status='COMPLETED'),
                'recordedSellerBonusesGBP',(SELECT count(*)*100 FROM rewards),
                'manuallyConfirmedBonuses',(SELECT count(*) FROM rewards WHERE "manualPayoutConfirmedAt" IS NOT NULL),
                'serviceFeesGBP',(SELECT coalesce(sum("platformFeePence"),0)/100.0 FROM service_payments
                    WHERE status IN ('PAID','RELEASED') AND "refundAmountPence"=0 AND "paidAt">=${start} AND "paidAt"<${end}),
                'failedPaymentRecords',(SELECT count(*) FROM receipts WHERE status='FAILED'),
                'pendingPaymentRecords',(SELECT count(*) FROM receipts WHERE status='PENDING')
            ) AS metrics
        `;
    return rows[0]?.metrics ?? {};
  }
  const [current, previous, snapshots] = await Promise.all([
    period(from, untilExclusive),
    period(prior.from, prior.untilExclusive),
    db.$queryRaw<Array<{ snapshot: Record<string, number> }>>`
            SELECT jsonb_build_object(
                'accounts',(SELECT count(*) FROM users WHERE "deletedAt" IS NULL),
                'emailVerifiedAccounts',(SELECT count(*) FROM users WHERE "deletedAt" IS NULL AND "isEmailVerified"),
                'registeredDealers',(SELECT count(*) FROM dealer_profiles WHERE "deletedAt" IS NULL),
                'verifiedDealers',(SELECT count(*) FROM dealer_profiles WHERE "deletedAt" IS NULL AND "isVerified"),
                'dealerRoleMismatches',(SELECT count(*) FROM dealer_profiles d JOIN users u ON u.id=d."userId"
                    WHERE d."deletedAt" IS NULL AND u."deletedAt" IS NULL AND d."isVerified" AND u.role NOT IN ('DEALER','ADMIN')),
                'activeRetailListings',(SELECT count(*) FROM listings WHERE status='ACTIVE' AND type='CLASSIFIED' AND "deletedAt" IS NULL),
                'activeAuctionListings',(SELECT count(*) FROM auctions WHERE status='ACTIVE' AND "endTime">NOW() AND "deletedAt" IS NULL),
                'blockedInvalidEmailAddresses',(SELECT count(*) FROM email_delivery_blocks WHERE reason='INVALID_RECIPIENT'),
                'senderAuthorisationFailures',(SELECT count(*) FROM email_delivery_blocks WHERE reason='SENDER_AUTH'),
                'deliveryMonitorErrors',(SELECT count(*) FROM email_delivery_poll_state WHERE "lastError" IS NOT NULL OR "lastSuccessAt" IS NULL OR "lastSuccessAt"<NOW()-interval '20 minutes'),
                'unlimitedPurchaseExemptions',(SELECT count(*) FROM admin_free_purchase_grants WHERE "revokedAt" IS NULL AND "expiresAt" IS NULL)
            ) AS snapshot
        `,
  ]);
  return {
    fromDay,
    toDay,
    previousFrom,
    previousTo,
    generatedAt: new Date().toISOString(),
    current,
    previous,
    snapshot: snapshots[0]?.snapshot ?? {},
    limitations: [
      'Database records, not bank or Stripe reconciliation. Manual bonus confirmations are admin-recorded payments; each bonus is valued at the current £100 policy.',
      'Auction competition counts the currently retained cycle of auctions starting in the selected range. Replaced historical cycles cannot be fully reconstructed from mutable auction rows. Archived real bids still count towards unique participation.',
      'Owner-related accounts are identified only by recorded director confirmations. Other accounts are not automatically independent dealers: test-account and ownership classification remains incomplete.',
      'Marketing, hosting, processing, HPI supplier and other operating costs are not reconciled here. Net profit, cash flow and acquisition costs remain unavailable.',
      'Service fees exclude refunded/part-refunded payments; boost income and older refunded receipts require separate reconciliation. No vehicle purchase price is platform revenue.',
    ],
  };
}
