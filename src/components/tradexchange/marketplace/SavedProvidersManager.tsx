"use client"
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import type { SavedProvidersController } from '@/lib/useSavedProviders'
import type { ProviderOffering } from '@/lib/tradeMarketplace'

export function SavedProvidersManager({ saved, visibleProviders }: { saved: SavedProvidersController; visibleProviders: ProviderOffering[] }) {
    const [requestedPage, setPage] = useState(0)
    if (!saved.actorId || !saved.ready) return null
    const ids = [...saved.ids], pageSize = 20, pages = Math.max(1, Math.ceil(ids.length / pageSize)), page = Math.min(requestedPage, pages - 1)
    const names = new Map(visibleProviders.map(provider => [provider.businessId, provider.businessName]))
    return <details className="rounded-lg border border-[var(--border-default)] p-3">
        <summary className="min-h-11 cursor-pointer font-semibold">Manage saved providers ({ids.length})</summary>
        <p className="my-3 text-sm">These entries belong to your account. Removing one does not change any booking.</p>
        {!ids.length ? <p className="text-sm">You have no saved providers.</p> : <ul className="space-y-3">
            {ids.slice(page * pageSize, (page + 1) * pageSize).map((id, index) => {
                const number = page * pageSize + index + 1, name = names.get(id), pending = saved.pending.has(id), uncertain = saved.uncertain.has(id)
                return <li key={id} className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-default)] pt-3">
                    <div><p className="font-semibold">{name || 'Saved provider ' + number}</p>{!name && <p className="text-sm">Details are not shown in the current results.</p>}</div>
                    <Button type="button" variant="outline" disabled={saved.loading || pending || uncertain}
                        aria-label={'Remove ' + (name || 'saved provider ' + number)}
                        onClick={() => void saved.setSaved(id, false, saved.actorId!)}>{pending ? 'Removing…' : uncertain ? 'Refresh to confirm' : 'Remove'}</Button>
                </li>
            })}
        </ul>}
        {pages > 1 && <nav aria-label="Saved provider entries" className="mt-4 grid grid-cols-2 items-center gap-3 sm:flex sm:justify-between">
            <Button type="button" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous saved entries</Button>
            <span className="order-first col-span-2 text-center sm:order-none">Page {page + 1} of {pages}</span>
            <Button type="button" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next saved entries</Button>
        </nav>}
    </details>
}
