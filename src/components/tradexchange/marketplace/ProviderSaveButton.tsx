"use client"
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { isSavedProviderId } from '@/lib/tradeMarketplace'
import type { SavedProvidersController } from '@/lib/useSavedProviders'

export function ProviderSaveButton({ businessId, businessName, returnTo, saved }: {
    businessId: string; businessName: string; returnTo: string; saved: SavedProvidersController
}) {
    if (saved.authLoading || !isSavedProviderId(businessId)) return null
    if (!saved.actorId) return <Link href={'/auth/login?redirect=' + encodeURIComponent(returnTo)} className="inline-flex min-h-12 items-center rounded-sm font-semibold text-[#c91620] underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c91620]! dark:text-[#fecaca] dark:focus-visible:outline-[#fecaca]!">Sign in to save provider</Link>
    const isSaved = saved.ids.has(businessId), pending = saved.pending.has(businessId), uncertain = saved.uncertain.has(businessId)
    return <div className="space-y-2">
        <Button type="button" variant="outline" aria-pressed={isSaved} aria-label={(isSaved ? 'Remove ' : 'Save ') + businessName + (isSaved ? ' from saved providers' : ' for your account')}
            disabled={!saved.ready || saved.loading || pending || uncertain}
            onClick={() => void saved.setSaved(businessId, !isSaved, saved.actorId!)}>
            {pending ? 'Updating saved provider…' : uncertain ? 'Refresh to confirm saved state' : isSaved ? 'Saved provider · Remove' : 'Save provider'}
        </Button>
        <p className="text-sm text-[var(--text-secondary)]">Saved for your account. This is not shared with your business.</p>
    </div>
}
