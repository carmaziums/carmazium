import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { TradeXchangePartnerAction } from '../TradeXchangeAccountActions'
import { PageJsonLd, SEO_SITE, SEO_TRADEXCHANGE } from '@/components/seo/PageJsonLd'
const categories = [
    { title: 'Vehicle Delivery', href: '/services/delivery?kind=delivery', photo: 'delivery', position: '50% 55%', description: 'Professional vehicle delivery to your chosen destination.' },
    { title: 'Vehicle Collection', href: '/services/delivery?kind=collection', photo: 'collection', position: '50% 62%', description: 'Collect from a seller, dealership or vehicle auction.' },
    { title: 'Vehicle Recovery', href: '/services/delivery?kind=recovery', photo: 'recovery', position: '50% 65%', description: 'Find recovery specialists and check vehicle suitability.' },
    { title: 'Vehicle Inspection', href: '/services/inspection', photo: 'inspection', position: '50% 50%', description: 'Book independent checks at the vehicle’s location.' },
]
export function TradeServicesHome() {
    return <div className="mx-auto max-w-7xl px-5 py-10 sm:py-14 space-y-8">
        <PageJsonLd path="/auctions" title="Trade Exchange Automotive Services | CarMazium"
            description="Find verified vehicle delivery, collection, recovery and inspection businesses and compare estimates from their published prices."
            about={SEO_TRADEXCHANGE} type="CollectionPage"
            mainEntity={{ "@type": "ItemList", "@id": SEO_SITE + "/auctions#service-directory",
                name: "Trade Exchange automotive services",
                itemListElement: categories.map((category, index) => ({ "@type": "ListItem", position: index + 1, url: SEO_SITE + category.href, name: category.title })) }} />
        <header className="max-w-4xl"><p className="text-sm font-bold uppercase tracking-widest text-primary">CarMazium Trade Exchange</p><h1 className="mt-3 text-4xl sm:text-5xl font-black font-heading tracking-tight leading-tight">Professional Automotive Services.</h1><p className="mt-5 text-lg sm:text-xl text-[var(--text-secondary)]">Find verified businesses, compare their prices and calculate your service cost.</p><p className="mt-3 text-lg font-bold">Find. Compare. Calculate. Book.</p></header>
        <section id="request-services" aria-label="Automotive services" className="scroll-mt-24 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {categories.map((c, i) => <Link key={c.photo} href={c.href} className="group flex flex-col overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] shadow-sm transition-shadow hover:shadow-lg hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
                <div className="relative aspect-[16/10] overflow-hidden bg-[var(--bg-input)]"><Image src={`/assets/images/trade-exchange/${c.photo}.webp`} alt="" fill sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 25vw" priority={i === 0} className="object-cover transition-transform duration-300 motion-safe:group-hover:scale-105" style={{ objectPosition: c.position }} /></div>
                <div className="flex flex-1 flex-col p-5"><h2 className="text-xl font-bold">{c.title}</h2><p className="mt-2 mb-5 text-[var(--text-secondary)] leading-relaxed">{c.description}</p><span className="mt-auto flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-3 py-3 font-bold text-white">Browse Providers <ArrowRight size={17} aria-hidden="true" /></span></div>
            </Link>)}
        </section>
        <section className="flex flex-col gap-5 rounded-2xl bg-slate-950 p-6 sm:p-8 text-white lg:flex-row lg:items-center lg:justify-between"><div className="max-w-3xl"><h2 className="text-2xl sm:text-3xl font-bold leading-tight">Your Business. Your Brand. Your Prices.<br /><span className="inline-block mt-2">9% supplier commission.</span></h2><p className="mt-4 text-lg text-slate-200">No bidding. No subscriptions. No unsuccessful lead charges.</p><p className="mt-1 text-lg text-slate-200">We earn when you earn.</p><p className="mt-3 text-sm text-slate-300">Under the planned terms, a £100 service costs the customer £103 including the 3% service charge. You receive £91 after commission. Refunds include the corresponding service charge. Existing jobs keep their agreed terms.</p></div><div className="shrink-0"><TradeXchangePartnerAction serviceActivation /></div></section>
        <p className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 text-sm text-[var(--text-secondary)]">Marketplace preview. Direct booking and checkout are not active. Category photographs illustrate services; they do not identify participating providers.</p>
    </div>
}
