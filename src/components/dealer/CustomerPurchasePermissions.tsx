"use client"
import * as React from 'react';
import { Button } from '@/components/ui/Button';
import { useServiceCustomerPermissions } from '@/lib/useServiceCustomerPermissions';
import { marketplaceExperienceEnabled } from '@/lib/tradeMarketplace';

export function CustomerPurchasePermissions({ businessId }: { businessId: string }) {
    if (!marketplaceExperienceEnabled || !businessId) return null;
    return <Controls key={businessId} businessId={businessId} />;
}
function Controls({ businessId }: { businessId: string }) {
    const state = useServiceCustomerPermissions(businessId);
    return <section aria-label="Staff service purchases" className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 space-y-4">
        <h3 className="text-xl font-bold text-[var(--text-primary)]">Staff service purchases</h3>
        <p className="text-base text-[var(--text-secondary)]">Only the owner can set these permissions.</p>
        {state.team && !state.loading && <p role="status" className="text-base text-[var(--text-secondary)]">{state.team.delegationActive
            ? 'Owner-granted staff access is enabled. Staff must use this business account; booking and payment availability is checked separately.'
            : 'Staff purchases are not active yet; save access settings ready for activation.'}</p>}
        <p className="text-base text-[var(--text-secondary)]">Booking access covers managing the business’s service bookings. Payment access is separate. Dealer roles and provider-team permissions do not grant either.</p>
        {state.loading && <p role="status">Loading permissions…</p>}
        {state.error && <p role="alert" className="text-red-700 dark:text-red-300">{state.error}</p>}
        <Button variant="outline" disabled={state.loading || state.saving !== null} onClick={() => void state.reload()}>Refresh purchase permissions</Button>
        {state.team && !state.team.members.length && <p>No active staff members. Add a team member before granting access.</p>}
        {state.team?.members.map(member => {
            const draft = state.drafts[member.staffId];
            return <fieldset key={member.staffId} disabled={state.locked} className="border border-[var(--border-default)] rounded-xl p-4 space-y-3">
                <legend className="font-semibold px-2">{member.name}</legend>
                <p className="break-all text-sm text-[var(--text-secondary)]">{member.email}</p>
                <label className="flex min-h-12 items-center gap-3"><input type="checkbox" aria-label={'Manage service bookings for ' + member.name}
                    checked={draft?.canBook ?? false} onChange={e => state.change(member.staffId, 'canBook', e.target.checked)} />Manage service bookings</label>
                <label className="flex min-h-12 items-center gap-3"><input type="checkbox" aria-label={'Make service payments for ' + member.name}
                    disabled={state.locked || !draft?.canBook} checked={draft?.canPay ?? false}
                    onChange={e => state.change(member.staffId, 'canPay', e.target.checked)} />Make service payments</label>
                <Button disabled={state.locked} onClick={() => void state.save(member.staffId)}>{state.saving === member.staffId ? 'Saving…' : 'Save purchase permissions'}</Button>
            </fieldset>;
        })}
    </section>;
}
