"use client"
import Link from 'next/link'
import { ProviderSaveButton } from './ProviderSaveButton'
import type { SavedProvidersController } from '@/lib/useSavedProviders'
import { ArrowRight, Building2, MapPin, ShieldCheck, Star, Truck, ClipboardCheck, Clock3 } from 'lucide-react'
import { profileImageStyle } from '@/lib/profileImagePresentation'
import { discoveryLabel, coverageLabel, completedJobsLabel, money, serviceLabels, type ProviderOffering } from '@/lib/tradeMarketplace'

export function priceLabel(provider: ProviderOffering) {
    if (provider.customerServiceChargePercent) return 'Calculate total including the 3% customer service charge'
    const model = provider.pricing?.model
    if (model?.kind === 'MILEAGE' && Number.isSafeInteger(model.pencePerMile) && model.pencePerMile >= 0) return `${money(model.pencePerMile)} per mile`
    if (model?.kind === 'FIXED' && Number.isSafeInteger(model.pricePence) && model.pricePence >= 0) return `Service price ${money(model.pricePence)}`
    const packages = Array.isArray(provider.inspectionPackages) ? provider.inspectionPackages : []
    const fixedPackages = packages.flatMap(p => p.pricing.model.kind === 'FIXED' && Number.isSafeInteger(p.pricing.model.pricePence) && p.pricing.model.pricePence >= 0 ? [p.pricing.model.pricePence] : [])
    if (fixedPackages.length) return `${fixedPackages.length === packages.length ? "Packages" : "Fixed-price packages"} from ${money(Math.min(...fixedPackages))}`
    return 'Calculate your price'
}
export function ProviderCard({ provider, journey = '', saved }: { provider: ProviderOffering; journey?: string; saved?: SavedProvidersController }) {
    const logo = provider.logo ? profileImageStyle(provider.logo, 'contain') : null
    const href = `/profile/${provider.businessUserId}${journey ? `?${journey}` : ''}#service-${provider.category}`
    const ServiceIcon = provider.category === 'inspection' ? ClipboardCheck : Truck
    const discovery = discoveryLabel(provider)
    const rating = provider.rating
    const hasRating = !!rating && Number.isSafeInteger(rating.count) && rating.count > 0 && typeof rating.average === 'number' && Number.isFinite(rating.average) && rating.average >= 0 && rating.average <= 5
    const ratingLabel = hasRating ? `Overall account rating ${rating!.average!.toFixed(1)}/5 (${rating!.count} ${rating!.count === 1 ? 'review' : 'reviews'})` : !rating || rating.count === 0 ? 'No account reviews yet' : 'Account rating unavailable'
    return <article className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] shadow-sm transition-shadow hover:shadow-lg [overflow-wrap:anywhere]">
        <Link href={href} className="group flex min-w-0 flex-1 flex-col rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-primary">
            <div className="relative isolate overflow-hidden bg-slate-950 px-4 py-5 text-white sm:px-5">
                <div className="absolute inset-0 bg-gradient-to-br from-slate-800 via-slate-950 to-red-950" aria-hidden="true" />
                <ServiceIcon size={104} strokeWidth={0.8} className="pointer-events-none absolute -right-3 -top-3 text-white/10" aria-hidden="true" />
                <div className="relative flex min-w-0 items-center gap-2 text-sm font-semibold text-red-200"><ServiceIcon size={18} className="shrink-0" aria-hidden="true" />{serviceLabels[provider.category]}</div>
                <div className="relative mt-4 flex flex-wrap items-center gap-3">
                    {logo ? <span className="block size-16 shrink-0 overflow-hidden rounded-xl border border-white/20 bg-white sm:size-20"><img src={logo.src} style={logo.style} alt="" loading="lazy" className="size-full" /></span> : <span className="flex size-16 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 sm:size-20"><Building2 size={28} aria-hidden="true" /></span>}
                    <div className="min-w-0 flex-1 basis-32"><h3 className="text-xl font-bold leading-tight text-white">{provider.businessName}</h3><p className="mt-2 flex items-start gap-1.5 text-sm text-slate-200"><MapPin size={16} className="mt-0.5 shrink-0" aria-hidden="true" /><span>Operating postcode area: {provider.operatingArea || 'Not provided'}</span></p></div>
                </div>
                {provider.verified === true && <p className="relative mt-4 flex items-center gap-2 text-sm font-semibold text-emerald-200"><ShieldCheck size={18} className="shrink-0" aria-hidden="true" /> Verified {serviceLabels[provider.category].toLowerCase()} provider</p>}
            </div>
            <div className="flex flex-1 flex-col gap-4 p-4 sm:p-5">
                {discovery && <p className="text-sm font-semibold text-[var(--text-primary)]">{discovery}</p>}
                <div className="rounded-xl bg-[var(--bg-input)] p-4"><p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">Published pricing</p><p className="mt-1 text-xl font-bold leading-snug">{priceLabel(provider)}</p>
                {!provider.customerServiceChargePercent && provider.pricing && <p className="mt-2 text-sm text-[var(--text-secondary)]">Minimum {money(provider.pricing.minimumPence)} · Base charge {money(provider.pricing.basePence)} · {provider.pricing.tax.mode === 'NONE' ? 'No provider VAT' : provider.pricing.tax.mode === 'INCLUSIVE' ? 'VAT included' : 'VAT added at calculation'}</p>}</div>
                {provider.description && <p className="text-sm leading-relaxed text-[var(--text-secondary)]">{provider.description}</p>}
                <dl className="grid gap-3 border-y border-[var(--border-default)] py-3 text-sm sm:grid-cols-2"><div className="min-w-0"><dt className="font-semibold">{provider.category === 'inspection' ? 'Service coverage' : 'Collection coverage'}</dt><dd className="mt-1 text-[var(--text-secondary)]">{coverageLabel(provider.collectionCoverage)}</dd></div>{provider.category !== 'inspection' && <div className="min-w-0"><dt className="font-semibold">Destination coverage</dt><dd className="mt-1 text-[var(--text-secondary)]">{coverageLabel(provider.destinationCoverage)}</dd></div>}</dl>
                {provider.coverageRequiresAddress && <p className="text-sm font-semibold">Radius coverage is provisional until the full service addresses are checked.</p>}
                <div className="space-y-2 text-sm"><p className="flex items-start gap-2 font-semibold"><Star size={17} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{ratingLabel}</span></p><p className="font-semibold">{completedJobsLabel(provider.completedJobs)}</p><p className="text-[var(--text-secondary)]">Across all services. Excludes test, refunded and disputed jobs.</p></div>
                <p className="flex items-start gap-2 text-sm text-[var(--text-secondary)]"><Clock3 size={17} className="mt-0.5 shrink-0" aria-hidden="true" /><span>Choose a date to check working hours. Booking capacity is confirmed separately.</span></p>
                <span className="mt-auto flex min-h-12 items-center justify-between gap-2 rounded-xl bg-[#c91620] px-4 py-3 font-bold text-white transition-colors group-hover:bg-red-800">View Provider &amp; Get Quote <ArrowRight size={18} className="shrink-0" aria-hidden="true" /></span>
            </div>
        </Link>
        {saved && <div className="border-t border-[var(--border-default)] px-4 py-3 sm:px-5"><ProviderSaveButton businessId={provider.businessId} businessName={provider.businessName} returnTo={href} saved={saved}/></div>}
    </article>
}
