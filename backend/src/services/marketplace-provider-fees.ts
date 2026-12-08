import { moneyPence, splitMarketplaceGross } from './marketplace-money';

/** Explicit future policy; never use it to reinterpret a historical 9%/91% booking. */
export const PROVIDER_PROCESSING_POLICY = 'provider-processing-2026-12-05-v1' as const;
export type ProviderProcessingSettlementInput = Readonly<{
    policyVersion: typeof PROVIDER_PROCESSING_POLICY;
    grossPence: number;
    refundedPence: number;
    processingFeePence: number;
    processingFeeReturnedPence: number;
}>;

/**
 * Pure allocation of confirmed amounts, not a fee estimator or transfer instruction.
 * Callers must independently bind the charge/fee/refund evidence to the immutable
 * booking and accepted policy. Missing fees are not zero. Connect/payout/dispute
 * charges are outside this policy. A provider liability needs separate recovery;
 * never send a negative transfer or reduce the customer's agreed refund.
 */
export function calculateProviderProcessingSettlement(input: ProviderProcessingSettlementInput) {
    if (input?.policyVersion !== PROVIDER_PROCESSING_POLICY) throw new Error('Unsupported provider processing fee policy.');
    const grossPence = moneyPence(input.grossPence, 'Agreed service amount');
    const refundedPence = moneyPence(input.refundedPence, 'Confirmed customer refund');
    const processingFeePence = moneyPence(input.processingFeePence, 'Confirmed processing fee');
    const processingFeeReturnedPence = moneyPence(input.processingFeeReturnedPence, 'Confirmed returned processing fee');
    if (refundedPence > grossPence) throw new Error('Customer refund exceeds the agreed service amount.');
    if (processingFeeReturnedPence > processingFeePence) throw new Error('Returned processing fee exceeds the original fee.');
    const remainingServicePence = grossPence - refundedPence;
    // Preserve the existing policy of proportional commission on the retained service value.
    const { platformFeePence, contractorPence } = splitMarketplaceGross(remainingServicePence);
    const retainedProcessingFeePence = processingFeePence - processingFeeReturnedPence;
    const net = contractorPence - retainedProcessingFeePence;
    return Object.freeze({
        policyVersion: PROVIDER_PROCESSING_POLICY,
        grossPence, refundedPence, remainingServicePence, platformFeePence,
        processingFeePence, processingFeeReturnedPence, retainedProcessingFeePence,
        providerTransferPence: Math.max(0, net),
        providerLiabilityPence: Math.max(0, -net),
    });
}
