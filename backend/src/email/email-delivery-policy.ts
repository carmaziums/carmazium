import { createHash } from 'node:crypto';

export type DeliveryFailure = 'INVALID_RECIPIENT' | 'TEMPORARY' | 'SENDER_AUTH' | 'UNKNOWN';
export const recipientHash = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

// Provider wording takes precedence: Apple has used 5.1.1 for sender authorisation.
export function classifyDeliveryFailure(status: string, diagnostic: string): DeliveryFailure {
    if (/unauthori[sz]ed sender|sender.*not.*authori[sz]ed|spf|dkim|dmarc|authentication.*fail/i.test(diagnostic)) return 'SENDER_AUTH';
    if (/mailbox.*full|quota.*exceed|over.*quota|temporar|try again/i.test(diagnostic) || /^4\./.test(status)) return 'TEMPORARY';
    if (/^(5\.1\.[1236])$/.test(status) || /mailbox not found|no such (user|recipient)|user unknown|recipient.*does not exist/i.test(diagnostic)) return 'INVALID_RECIPIENT';
    return 'UNKNOWN';
}

export function failureDelayMs(reason: DeliveryFailure): number | null {
    if (reason === 'INVALID_RECIPIENT') return null;
    return reason === 'SENDER_AUTH' ? 24 * 3600000 : 6 * 3600000;
}
