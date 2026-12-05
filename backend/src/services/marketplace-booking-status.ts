export type MarketplacePendingBookingStatus = 'AWAITING_PROVIDER' | 'AWAITING_PAYMENT';

/** Read-model only. Never infer confirmation from an unknown event or hide
 * historical work/payment status when new bookings are disabled. */
export function marketplacePendingBookingStatus(
    job: { status: string; acceptedAt?: Date | null },
    booking: { mode?: string; events?: readonly { action: string }[] },
): MarketplacePendingBookingStatus | undefined {
    if (job.status !== 'ACCEPTED' || !['INSTANT', 'PROVIDER_CONFIRMED'].includes(booking.mode ?? '')) return undefined;
    const action = booking.events?.[0]?.action;
    if (action === 'REQUESTED' && booking.mode === 'PROVIDER_CONFIRMED' && job.acceptedAt === null)
        return 'AWAITING_PROVIDER';
    if (action === 'CONFIRMED') {
        // The intrinsic also accepts genuine Dates from another runtime realm,
        // while rejecting strings, date-shaped objects and invalid timestamps.
        try { if (Number.isFinite(Date.prototype.getTime.call(job.acceptedAt))) return 'AWAITING_PAYMENT'; }
        catch { return undefined; }
    }
    return undefined;
}
