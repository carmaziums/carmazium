/** Integer-only GBP arithmetic shared by legacy settlement and new quotations. */
export const MARKETPLACE_COMMISSION_BPS = 900;
export const MAX_MONEY_PENCE = 2_147_483_647; // existing PostgreSQL Int columns

export function unsignedInteger(value: number, label: string, max = Number.MAX_SAFE_INTEGER): number {
    if (!Number.isSafeInteger(value) || value < 0 || value > max) {
        throw new Error(`${label} must be a non-negative integer no greater than ${max}.`);
    }
    return value;
}

export function moneyPence(value: number, label = 'Amount'): number {
    return unsignedInteger(value, label, MAX_MONEY_PENCE);
}

/** Non-negative rational, rounded half up exactly once at the specified boundary. */
export function roundRatio(numerator: bigint, denominator: bigint): number {
    if (numerator < 0n || denominator <= 0n) throw new Error('Invalid monetary ratio.');
    const rounded = (numerator * 2n + denominator) / (denominator * 2n);
    if (rounded > BigInt(MAX_MONEY_PENCE)) throw new Error('Amount exceeds supported monetary range.');
    return Number(rounded);
}

export function splitMarketplaceGross(grossPence: number) {
    moneyPence(grossPence);
    const platformFeePence = roundRatio(BigInt(grossPence) * BigInt(MARKETPLACE_COMMISSION_BPS), 10_000n);
    return { platformFeePence, contractorPence: grossPence - platformFeePence };
}
