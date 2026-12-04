"use client"
import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { marketplaceVehicle } from '@/lib/marketplaceVehicle'
import { ServiceMarketplace } from './ServiceMarketplace'

export function MarketplaceEntry({ service }: { service: 'delivery' | 'inspection' }) {
    return <Suspense fallback={<p role="status" className="p-8">Loading service providers…</p>}><Entry service={service} /></Suspense>
}
function Entry({ service }: { service: 'delivery' | 'inspection' }) {
    const params = useSearchParams(), kind = params.get('kind')
    const category = service === 'inspection' ? 'inspection' : kind === 'collection' || kind === 'recovery' ? kind : 'delivery'
    const selectedVehicle = marketplaceVehicle(params)
    return <ServiceMarketplace key={JSON.stringify([category, selectedVehicle])} initialCategory={category} selectedVehicle={selectedVehicle} />
}
