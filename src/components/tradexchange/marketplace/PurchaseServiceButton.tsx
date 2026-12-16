"use client"
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/context/AuthContext'
import { purchaseServiceContext, type PurchaseServiceSource, type ServiceCategory } from '@/lib/tradeMarketplace'
import { marketplaceVehicleJourney } from '@/lib/marketplaceVehicle'
import { Button } from '@/components/ui/Button'

export function PurchaseServiceButton({ category, source }: { category: ServiceCategory; source: PurchaseServiceSource }) {
    const { user } = useAuth()
    return <PurchaseAction key={JSON.stringify([user?.id, category, source])} category={category} source={source} />
}
function PurchaseAction({ category, source }: { category: ServiceCategory; source: PurchaseServiceSource }) {
    const router = useRouter(), scope = useRef({ active: true, pending: false })
    const [busy, setBusy] = useState(false), [error, setError] = useState('')
    useEffect(() => { const current = { active: true, pending: false }; scope.current = current; return () => { current.active = false } }, [])
    async function open() {
        const current = scope.current
        if (!current.active || current.pending) return
        current.pending = true; setBusy(true); setError('')
        try {
            const value = await purchaseServiceContext(category, source)
            if (!current.active) return
            if (value.existingJob) router.push(value.existingJob.href)
            else router.push('/services/' + (category === 'inspection' ? 'inspection' : 'delivery') + '/new?' +
                marketplaceVehicleJourney('', value) + '&kind=' + category)
        } catch (e) { if (current.active) setError(e instanceof Error ? e.message : 'Could not check this purchase. Try again.') }
        finally { current.pending = false; if (current.active) setBusy(false) }
    }
    return <div className="space-y-2"><Button className="min-h-12" onClick={open} disabled={busy}>
        {busy ? 'Checking purchase…' : category === 'inspection' ? 'Find inspection providers' : 'Find transport providers'}
    </Button>{error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}</div>
}
