import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from './apiClient';

export type CustomerGrant = { staffId: string; name: string; email: string; canBook: boolean; canPay: boolean; revision: number };
export type CustomerPermissionTeam = { businessId: string; businessName: string; ownerUserId: string; delegationActive: boolean; members: CustomerGrant[] };
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
export function validateCustomerTeam(value: any, businessId: string): CustomerPermissionTeam {
    if (!value || value.businessId !== businessId || !id(value.ownerUserId) || typeof value.businessName !== 'string' ||
        typeof value.delegationActive !== 'boolean' || !Array.isArray(value.members)) throw Error('Service purchase permissions could not be verified.');
    const seen = new Set<string>();
    for (const m of value.members) {
        if (!m || !id(m.staffId) || seen.has(m.staffId) || typeof m.name !== 'string' || typeof m.email !== 'string' ||
            typeof m.canBook !== 'boolean' || typeof m.canPay !== 'boolean' || (m.canPay && !m.canBook) ||
            !Number.isSafeInteger(m.revision) || m.revision < 0) throw Error('Service purchase permissions could not be verified.');
        seen.add(m.staffId);
    }
    return value;
}
export function validateCustomerGrant(value: any, businessId: string, draft: CustomerGrant) {
    if (!value || value.businessId !== businessId || value.staffId !== draft.staffId || typeof value.delegationActive !== 'boolean' ||
        value.canBook !== draft.canBook || value.canPay !== draft.canPay || value.revision !== draft.revision + 1)
        throw Error('The permission change could not be verified. Refresh before trying again.');
}
export function useServiceCustomerPermissions(businessId: string) {
    const current = useRef({ active: true, busy: false, ready: false, read: 0 });
    const [team, setTeam] = useState<CustomerPermissionTeam | null>(null);
    const [drafts, setDrafts] = useState<Record<string, CustomerGrant>>({});
    const [loading, setLoading] = useState(true), [saving, setSaving] = useState<string | null>(null), [error, setError] = useState('');
    const load = useCallback(async (afterSave = false) => {
        const scope = current.current;
        if (!scope.active || !businessId || (scope.busy && !afterSave)) return;
        const read = ++scope.read; scope.ready = false; setLoading(true); setError('');
        try {
            const result = await apiClient<{ success?: boolean; data: unknown }>('/services/customer-permissions/team');
            if (!scope.active || scope.read !== read) return;
            if (result?.success === false) throw Error('Could not load permissions.');
            const next = validateCustomerTeam(result?.data, businessId);
            setTeam(next); setDrafts(Object.fromEntries(next.members.map(m => [m.staffId, { ...m }]))); scope.ready = true;
        } catch (e) {
            if (scope.active && scope.read === read) { setTeam(null); setDrafts({}); setError(e instanceof Error ? e.message : 'Could not load permissions.'); }
        } finally { if (scope.active && scope.read === read) setLoading(false); }
    }, [businessId]);
    useEffect(() => {
        const scope = { active: true, busy: false, ready: false, read: 0 }; current.current = scope;
        setTeam(null); setDrafts({}); setSaving(null); void load();
        return () => { scope.active = false; scope.read++; };
    }, [load]);
    function change(staffId: string, field: 'canBook' | 'canPay', checked: boolean) {
        if (!current.current.active || !current.current.ready || current.current.busy) return;
        setDrafts(all => {
            const member = all[staffId]; if (!member || (field === 'canPay' && !member.canBook)) return all;
            return { ...all, [staffId]: { ...member, [field]: checked, ...(field === 'canBook' && !checked ? { canPay: false } : {}) } };
        });
    }
    async function save(staffId: string) {
        const scope = current.current, draft = drafts[staffId];
        if (!scope.active || scope.busy || !scope.ready || !team || !draft) return;
        scope.busy = true; setSaving(staffId); setError('');
        try {
            const result = await apiClient<{ success?: boolean; data: unknown }>('/services/customer-permissions/staff/' + staffId, {
                method: 'PUT', body: JSON.stringify({ canBook: draft.canBook, canPay: draft.canPay, expectedRevision: draft.revision }),
            });
            if (!scope.active) return;
            if (result?.success === false) throw Error('Could not save permissions.');
            validateCustomerGrant(result?.data, businessId, draft);
            await load(true);
        } catch (e) {
            if (scope.active) { scope.ready = false; setTeam(null); setDrafts({}); setError(e instanceof Error ? e.message : 'Could not save permissions.'); }
        } finally { scope.busy = false; if (scope.active) setSaving(null); }
    }
    return { team, drafts, loading, saving, error, change, save, reload: () => load(), locked: loading || saving !== null || !team };
}
