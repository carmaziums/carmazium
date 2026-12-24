import { apiClient } from './apiClient';
import { getPartnerProfile, getMyCapabilities, type PartnerProfile, type ContractorCapability } from './servicesApi';
import { getWorkspaceSnapshot } from './tradeWorkspaceAdapter';
import { loadOfferings, saveOffering, serviceCategories, type OfferingRevision, type OfferingConfiguration, type TransportSettings, type ServiceCategory } from './tradeMarketplace';

export type PricingScope = { userId: string; selected: string; version: number };
export type OwnerPricing = { profile: PartnerProfile; capabilities: ContractorCapability[]; rows: OfferingRevision[] };
export const copyPricingData = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);

export function ownerPricingContext(profile: unknown, scope: PricingScope): profile is PartnerProfile {
    if (!profile || typeof profile !== 'object') return false;
    const owner = profile as PartnerProfile & { deletedAt?: unknown; dealerProfile?: NonNullable<PartnerProfile['dealerProfile']> & { userId?: string; deletedAt?: unknown } };
    return identifier(scope.userId) && owner.id === scope.userId && !owner.deletedAt && identifier(owner.dealerProfile?.id)
        && owner.dealerProfile?.userId === scope.userId && !owner.dealerProfile?.deletedAt
        && (scope.selected === 'dealer:' + owner.dealerProfile.id || (scope.selected === 'provider' && owner.role === 'CONTRACTOR'));
}
export function assertPricingScope(scope: PricingScope) {
    const current = getWorkspaceSnapshot();
    if (current.userId !== scope.userId || current.selected !== scope.selected || current.version !== scope.version)
        throw new Error('Your active account changed. Open service prices again.');
}
function owner(profile: unknown, scope: PricingScope) {
    assertPricingScope(scope);
    if (!ownerPricingContext(profile, scope)) throw new Error('Service prices are available only in the business owner’s own workspace.');
    return profile;
}
function verifiedRows(rows: OfferingRevision[], capabilities: ContractorCapability[]): OfferingRevision[] {
    if (!Array.isArray(rows)) throw new Error('Saved service prices could not be verified. Reload before editing.');
    const seen = new Set<string>();
    for (const row of rows) {
        const capability = capabilities.find(cap => cap.id === row?.capabilityId);
        const key = row?.capabilityId + ':' + row?.category;
        const config = row?.configuration;
        if (!identifier(row?.id) || !capability || !serviceCategories.includes(row.category) || seen.has(key)
            || capability.serviceType !== (row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY')
            || !Number.isSafeInteger(row.revision) || row.revision < 1 || !config || config.schemaVersion !== 1
            || typeof config.title !== 'string' || !Array.isArray(config.inspectionPackages) || !Array.isArray(config.vehicleTypes))
            throw new Error('Saved service prices could not be verified. Reload before editing.');
        seen.add(key);
    }
    return copyPricingData(rows);
}
export async function loadOwnerPricing(scope: PricingScope): Promise<OwnerPricing> {
    assertPricingScope(scope);
    if (scope.selected === 'personal') throw new Error('Choose your own business workspace to manage service prices.');
    const profile = owner(await getPartnerProfile(), scope);
    // /users/me returns the account id; these separate ids identify the owned contractor profile.
    const contractor = (profile as PartnerProfile & { contractorProfile?: { id: string; userId: string; deletedAt?: unknown } | null }).contractorProfile;
    if (!contractor) return { profile, capabilities: [], rows: [] };
    if (!identifier(contractor.id) || contractor.userId !== scope.userId || contractor.deletedAt) throw new Error('Your service ownership could not be verified.');
    const mine = await getMyCapabilities(); assertPricingScope(scope);
    if (!Array.isArray(mine.capabilities) || mine.profile?.id !== contractor.id || (mine.capabilities.length && !identifier(mine.profile?.id))
        || mine.capabilities.some(cap => !identifier(cap.id) || cap.contractorId !== mine.profile?.id)
        || new Set(mine.capabilities.map(cap => cap.id)).size !== mine.capabilities.length)
        throw new Error('Your service ownership could not be verified.');
    const capabilities = mine.capabilities.filter(cap => ['DELIVERY', 'INSPECTION'].includes(cap.serviceType));
    const rows = verifiedRows(await loadOfferings(), capabilities); assertPricingScope(scope);
    return { profile, capabilities, rows };
}
export type PricingSave = { kind: 'transport'; capabilityId: string; settings: TransportSettings }
    | { kind: 'inspection'; capabilityId: string; configuration: OfferingConfiguration };
export async function saveOwnerPricing(scope: PricingScope, previous: OwnerPricing, change: PricingSave): Promise<OwnerPricing> {
    assertPricingScope(scope);
    const fresh = owner(await getPartnerProfile(), scope); // Recheck fresh owner context before dispatching any write.
    const contractor = (fresh as PartnerProfile & { contractorProfile?: { id: string; userId: string; deletedAt?: unknown } | null }).contractorProfile;
    if (!contractor || contractor.userId !== scope.userId || contractor.deletedAt) throw new Error('Your service ownership could not be verified.');
    const capability = previous.capabilities.find(cap => cap.id === change.capabilityId && cap.contractorId === contractor.id && cap.serviceType === (change.kind === 'inspection' ? 'INSPECTION' : 'DELIVERY'));
    if (!capability) throw new Error('This service is not part of the verified business.');
    const oldRows = previous.rows.filter(row => row.capabilityId === capability.id);
    let saved: OfferingRevision[];
    if (change.kind === 'inspection') {
        const expected = oldRows.find(row => row.category === 'inspection')?.revision ?? 0;
        saved = [await saveOffering(capability.id, 'inspection', expected, copyPricingData(change.configuration))];
    } else {
        const expectedRevisions = Object.fromEntries(['delivery', 'collection', 'recovery'].map(category => [category, oldRows.find(row => row.category === category)?.revision ?? 0]));
        const response = await apiClient<{ data: OfferingRevision[] }>('/services/capabilities/' + encodeURIComponent(capability.id) + '/transport-settings', {
            method: 'PUT', body: JSON.stringify({ settings: copyPricingData(change.settings), expectedRevisions }),
        });
        saved = response.data;
    }
    assertPricingScope(scope);
    const checked = verifiedRows(saved, previous.capabilities);
    const categories: ServiceCategory[] = change.kind === 'inspection' ? ['inspection'] : ['delivery', 'collection', 'recovery'];
    if (checked.length !== categories.length || categories.some(category => !checked.some(row => row.category === category && row.capabilityId === capability.id
        && row.revision === (oldRows.find(old => old.category === category)?.revision ?? 0) + 1)))
        throw new Error('The save result could not be verified. Reload before saving again.');
    return { ...previous, rows: [...previous.rows.filter(row => row.capabilityId !== capability.id || !categories.includes(row.category)), ...checked] };
}


export type OwnerPublicationReadiness = { revisionId: string; reasons: string[]; eligible: boolean };
export type OwnerPublicationLease = { assertCurrent: () => void; finish: (unconfirmed: boolean) => void };
export class PublicationUpdateUnconfirmedError extends Error {
    constructor() { super('The publication update could not be confirmed. Reload saved prices before making another change.'); }
}
function publicationRow(previous: OwnerPricing, id: string) {
    const row = previous.rows.find(value => value.id === id);
    if (!row || !identifier(row.id) || !Number.isSafeInteger(row.revision) || row.revision < 1)
        throw new Error('Reload the saved service revision before checking publication.');
    return row;
}
async function publicationOwner(scope: PricingScope, previous: OwnerPricing, id: string, assertCurrent: () => void) {
    assertCurrent(); assertPricingScope(scope);
    const fresh = owner(await getPartnerProfile(), scope); assertCurrent();
    const contractor = (fresh as PartnerProfile & { contractorProfile?: { id: string; userId: string; deletedAt?: unknown } | null }).contractorProfile;
    const row = publicationRow(previous, id);
    if (!contractor || !identifier(contractor.id) || contractor.userId !== scope.userId || contractor.deletedAt ||
        !previous.capabilities.some(cap => cap.id === row.capabilityId && cap.contractorId === contractor.id &&
            cap.serviceType === (row.category === 'inspection' ? 'INSPECTION' : 'DELIVERY')))
        throw new Error('This service is not part of the verified business.');
    assertPricingScope(scope); assertCurrent();
    return row;
}
function publicationReadiness(value: unknown, id: string): OwnerPublicationReadiness {
    const data = value as Partial<OwnerPublicationReadiness> | null;
    if (!data || data.revisionId !== id || !Array.isArray(data.reasons) || data.reasons.length > 100 ||
        data.reasons.some(reason => typeof reason !== 'string' || !reason.trim() || reason.length > 200) ||
        new Set(data.reasons).size !== data.reasons.length || typeof data.eligible !== 'boolean' ||
        data.eligible !== (data.reasons.length === 0))
        throw new Error('Publication checks could not be verified. Check the saved service again.');
    return { revisionId: id, reasons: [...data.reasons], eligible: data.eligible };
}
async function readPublicationReadiness(scope: PricingScope, id: string, assertCurrent: () => void) {
    assertCurrent(); assertPricingScope(scope);
    const response = await apiClient<{ data: unknown }>('/services/marketplace/revisions/' + encodeURIComponent(id) + '/readiness', { expectedActorId: scope.userId });
    assertPricingScope(scope); assertCurrent();
    return publicationReadiness(response.data, id);
}
export async function checkOwnerPublication(scope: PricingScope, previous: OwnerPricing, id: string, assertCurrent: () => void): Promise<OwnerPublicationReadiness> {
    await publicationOwner(scope, previous, id, assertCurrent);
    return readPublicationReadiness(scope, id, assertCurrent);
}
export async function updateOwnerPublication(scope: PricingScope, previous: OwnerPricing, id: string, action: 'PUBLISH' | 'PAUSE', assertCurrent: () => void):
    Promise<{ kind: 'blocked'; readiness: OwnerPublicationReadiness } | { kind: 'updated'; revisionId: string; published: boolean }> {
    if (action !== 'PUBLISH' && action !== 'PAUSE') throw new Error('Choose publish or pause.');
    await publicationOwner(scope, previous, id, assertCurrent);
    if (action === 'PUBLISH') {
        const readiness = await readPublicationReadiness(scope, id, assertCurrent);
        if (!readiness.eligible) return { kind: 'blocked', readiness };
    }
    assertPricingScope(scope); assertCurrent();
    try {
        const response = await apiClient<{ data: { revisionId: string; published: boolean } }>('/services/marketplace/revisions/' + encodeURIComponent(id) + '/publication', {
            method: 'POST', expectedActorId: scope.userId, body: JSON.stringify({ action }),
        });
        assertPricingScope(scope); assertCurrent();
        if (response.data?.revisionId !== id || response.data.published !== (action === 'PUBLISH'))
            throw new Error('Unexpected publication response.');
        return { kind: 'updated', revisionId: id, published: action === 'PUBLISH' };
    } catch { throw new PublicationUpdateUnconfirmedError(); }
}
