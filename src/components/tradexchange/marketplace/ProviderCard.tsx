"use client"
import Link from 'next/link'
import { ProviderSaveButton } from './ProviderSaveButton'
import type { SavedProvidersController } from '@/lib/useSavedProviders'
import { Building2, ShieldCheck } from 'lucide-react'
import { profileImageStyle } from '@/lib/profileImagePresentation'
import { discoveryLabel, coverageLabel, completedJobsLabel, money, serviceLabels, type ProviderOffering } from '@/lib/tradeMarketplace'

export function priceLabel(provider: ProviderOffering) {
    if (provider.customerServiceChargePercent) return 'Calculate total including the 3% customer service charge'
    const model = provider.pricing?.model
    if (model?.kind === 'MILEAGE') return `${money(model.pencePerMile)} per mile`
    if (model?.kind === 'FIXED') return `Service price ${money(model.pricePence)}`
    if (provider.inspectionPackages.length) return `Packages from ${money(Math.min(...provider.inspectionPackages.map(p => p.pricing.model.kind === 'FIXED' ? p.pricing.model.pricePence : Infinity)))}`
    return 'Calculate your price'
}
export function ProviderCard({ provider, journey = '', saved }: { provider: ProviderOffering; journey?: string; saved?: SavedProvidersController }) {
    const logo = provider.logo ? profileImageStyle(provider.logo, 'contain') : null
    return <article className="min-w-0 space-y-3"><Link href={`/profile/${provider.businessUserId}${journey ? `?${journey}` : ''}#service-${provider.category}`} className="group block min-w-0 [overflow-wrap:anywhere] shadow-sm transition-shadow hover:shadow-lg rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 hover:border-primary focus-visible:outline-2 focus-visible:outline-primary">
        <div className="flex flex-wrap gap-4 items-center">{logo ? <img src={logo.src} style={logo.style} alt={`${provider.businessName} logo`} loading="lazy" className="size-24 rounded-xl bg-white" /> : <span className="flex size-24 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-input)]"><Building2 aria-hidden="true" /></span>}<div className="min-w-0 flex-1 basis-40"><h3 className="text-xl font-bold group-hover:text-primary">{provider.businessName}</h3><p className="text-sm text-[var(--text-secondary)]">Operating postcode area: {provider.operatingArea || 'Not provided'}</p></div></div>
        {discoveryLabel(provider) && <p className="mt-3 text-sm text-[var(--text-primary)]">{discoveryLabel(provider)}</p>}
        <p className="mt-4 font-semibold">{serviceLabels[provider.category]}</p><p className="mt-1 text-sm text-[var(--text-secondary)]">{provider.description}</p>
        <dl className="mt-4 space-y-2 text-sm"><div><dt className="font-semibold">{provider.category === 'inspection' ? 'Service coverage' : 'Collection coverage'}</dt><dd>{coverageLabel(provider.collectionCoverage)}</dd></div>{provider.category !== 'inspection' && <div><dt className="font-semibold">Destination coverage</dt><dd>{coverageLabel(provider.destinationCoverage)}</dd></div>}</dl>
        {provider.coverageRequiresAddress && <p className="mt-3 text-sm font-semibold">Radius coverage is provisional until the full service addresses are checked.</p>}
        <p className="mt-4 text-xl font-bold">{priceLabel(provider)}</p>{!provider.customerServiceChargePercent && provider.pricing && <p className="text-sm">Minimum {money(provider.pricing.minimumPence)} · Base charge {money(provider.pricing.basePence)} · {provider.pricing.tax.mode === 'NONE' ? 'No provider VAT' : provider.pricing.tax.mode === 'INCLUSIVE' ? 'VAT included' : 'VAT added at calculation'}</p>}
        <p className="mt-3 text-sm font-semibold">{provider.rating?.count && provider.rating.average != null ? `Overall account rating ${provider.rating.average.toFixed(1)}/5 (${provider.rating.count} ${provider.rating.count === 1 ? 'review' : 'reviews'})` : 'No account reviews yet'}</p>
        <p className="mt-3 text-sm font-semibold">{completedJobsLabel(provider.completedJobs)}</p>
        <p className="text-sm text-[var(--text-secondary)]">Across all services. Excludes test, refunded and disputed jobs.</p>
        {provider.verified && <p className="mt-4 flex items-center gap-2 text-sm"><ShieldCheck size={17} aria-hidden="true" /> Verified {serviceLabels[provider.category].toLowerCase()} provider</p>}
        <p className="mt-2 text-sm text-[var(--text-secondary)]">Choose a date to check working hours. Booking capacity is confirmed separately.</p><span className="mt-5 flex min-h-12 items-center justify-center rounded-xl bg-[#c91620] px-4 py-3 font-bold text-white">View Provider & Get Quote →</span>
    </Link>{saved && <div className="px-2 pb-2"><ProviderSaveButton businessId={provider.businessId} businessName={provider.businessName} returnTo={`/profile/${provider.businessUserId}${journey ? `?${journey}` : ''}#service-${provider.category}`} saved={saved}/></div>}</article>
}
