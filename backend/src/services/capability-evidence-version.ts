import { createHash } from 'node:crypto';

// Only durable review content participates: refreshed signed URLs and names do not.
const fields = ['id', 'scope', 'entityId', 'submittedById', 'kind', 'label', 'note',
    'storagePath', 'evidenceType', 'evidenceStatus', 'evidenceIssuer', 'evidenceReference',
    'evidenceValidFrom', 'evidenceExpiresAt', 'evidenceReviewedAt', 'evidenceReviewedById',
    'evidenceReviewNote'] as const;

export function capabilityEvidenceVersion(entry: Record<string, any>): string {
    const values = fields.map(key => {
        const value = entry[key];
        if (value == null) return null;
        if (['evidenceValidFrom', 'evidenceExpiresAt', 'evidenceReviewedAt'].includes(key)) {
            const date = new Date(value);
            return Number.isFinite(date.getTime()) ? date.toISOString() : String(value);
        }
        return value;
    });
    return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}
