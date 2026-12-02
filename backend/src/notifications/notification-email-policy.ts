export interface NotificationEmailPolicyInput {
    type: string;
    data?: Record<string, any> | null;
}

export interface NotificationEmailPolicyDecision {
    eligible: boolean;
    delayMs: number;
    reason?: string;
}

/**
 * Notification types that already have a purpose-built transactional email
 * in the same business flow. The generic notification email worker must never
 * send a second copy for these.
 */
const DEDICATED_EMAIL_TYPES = new Set([
    'WARRANTY_ORDER',
    'OFFER_RECEIVED',
    'OFFER_ACCEPTED',
    'OFFER_REJECTED',
    'OFFER_COUNTERED',

    'AUCTION_WON',
    'AUCTION_ENDED',
    'AUCTION_ENDED_NO_SALE',
    'AUCTION_FEE_REMINDER',
    'AUCTION_PROVISIONAL_REMINDER',
    'AUCTION_PROVISIONAL_EXPIRED',
    'AUCTION_PROVISIONAL_DECLINED',
    'AUCTION_PROVISIONAL_BID',
    'AUCTION_PROVISIONAL_EMAIL_FAILURE',
    // Both live below-reserve bids and ended provisional sales already send
    // sendAuctionProvisionalOfferEmail to the seller.
    'AUCTION_OFFER_RECEIVED',
    'AUCTION_LIVE_OFFER_DIGEST',

    'HANDOVER_APPROVED',
    'HANDOVER_DENIED',
    'HANDOVER_PAYOUT_RECORDED',

    'KYC_APPROVED',
    'KYC_REJECTED',

    // HPI completion already sends sendHpiReportReadyAlert to the seller.
    'HPI_REPORT_READY',

    // Existing users added to a dealership already receive sendStaffAddedEmail.
    'TEAM_INVITE',

    'LISTING_APPROVED',
    'LISTING_REJECTED',

    // TradeXchange's own transactional messages are sent by ServicesService.
    // Keep the durable account/push notification, but do not email the
    // customer/provider twice when generic notification email is enabled.
    'SERVICE_CAPABILITY_APPROVED',
    'SERVICE_CAPABILITY_REJECTED',
    'SERVICE_JOB_PAID',
    'SERVICE_JOB_COMPLETED',
    'SERVICE_PAYOUT_RELEASED',
]);

export const CHAT_NOTIFICATION_EMAIL_DELAY_MS = 5 * 60 * 1000;

export function notificationEmailPolicy(
    input: NotificationEmailPolicyInput,
): NotificationEmailPolicyDecision {
    if (input.data?.adminBroadcast === true) {
        return { eligible: false, delayMs: 0, reason: 'admin-broadcast-has-own-email' };
    }

    // A new TradeXchange quote has its own personalised email. An updated
    // quote does not: keep the generic account/email update available for
    // subscribers, rather than accidentally silencing legitimate updates.
    if (input.type === 'SERVICE_QUOTE_RECEIVED' && input.data?.dedicatedServiceEmail === true) {
        return { eligible: false, delayMs: 0, reason: 'dedicated-email-exists' };
    }

    if (DEDICATED_EMAIL_TYPES.has(input.type)) {
        return { eligible: false, delayMs: 0, reason: 'dedicated-email-exists' };
    }

    if (input.type === 'MESSAGE_RECEIVED' || input.type === 'NEW_MESSAGE') {
        return { eligible: true, delayMs: CHAT_NOTIFICATION_EMAIL_DELAY_MS };
    }

    return { eligible: true, delayMs: 0 };
}
