import { capabilityEvidenceVersion } from './capability-evidence-version';

describe('Displayed capability evidence revision', () => {
    const row = { id: 'document', scope: 'CAPABILITY', entityId: 'capability', kind: 'DOCUMENT',
        storagePath: 'private/original.pdf', evidenceType: 'INSPECTION_PUBLIC_LIABILITY',
        evidenceStatus: 'PENDING', evidenceExpiresAt: new Date('2027-01-01T00:00:00.000Z') };
    it.each([
        { id: 'other-document' }, { entityId: 'other-capability' }, { kind: 'PHOTO' },
        { storagePath: 'private/replacement.pdf' }, { label: 'Corrected certificate' },
        { evidenceIssuer: 'Corrected insurer' }, { evidenceReference: 'Corrected policy' },
        { evidenceValidFrom: '2026-12-10' }, { evidenceExpiresAt: '2026-12-31' },
        { evidenceType: 'DELIVERY_PUBLIC_LIABILITY' }, { evidenceStatus: 'APPROVED' },
        { evidenceReviewedAt: '2026-12-04' }, { evidenceReviewedById: 'other-reviewer' },
        { evidenceReviewNote: 'Corrected review' },
    ])('changes when displayed document or review content changes: %j', change => {
        expect(capabilityEvidenceVersion({ ...row, ...change })).not.toBe(capabilityEvidenceVersion(row));
    });
    it('survives JSON date serialization and signed preview URL refresh', () => {
        expect(capabilityEvidenceVersion({ ...JSON.parse(JSON.stringify(row)), url: 'new-signed-preview', submittedByFirstName: 'Updated name' }))
            .toBe(capabilityEvidenceVersion(row));
    });
    it('does not expose a private storage path in the opaque revision', () => {
        expect(capabilityEvidenceVersion(row)).toMatch(/^[a-f0-9]{64}$/);
        expect(capabilityEvidenceVersion(row)).not.toContain(row.storagePath);
    });
});
