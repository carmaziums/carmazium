import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, BadgeCheck, Calculator, Search, ShieldCheck, MapPin, CheckCircle2, Gavel, Banknote } from 'lucide-react'
import { TradeXchangeAccountActions, TradeXchangePartnerAction } from '../TradeXchangeAccountActions'
import { deliveryServiceEnabled, inspectionServiceEnabled, financeServiceEnabled, warrantyServiceEnabled } from '@/lib/featureFlags'
import { PageJsonLd, SEO_SITE, SEO_TRADEXCHANGE } from '@/components/seo/PageJsonLd'
const categories = [
    { title: 'Vehicle Delivery', href: '/services/delivery?kind=delivery', photo: 'delivery', position: '50% 55%', description: 'Professional vehicle delivery to your chosen destination.' },
    { title: 'Vehicle Collection', href: '/services/delivery?kind=collection', photo: 'collection', position: '50% 62%', description: 'Collect from a seller, dealership or vehicle auction.' },
    { title: 'Vehicle Recovery', href: '/services/delivery?kind=recovery', photo: 'recovery', position: '50% 65%', description: 'Find recovery specialists and check vehicle suitability.' },
    { title: 'Vehicle Inspection', href: '/services/inspection', photo: 'inspection', position: '50% 50%', description: 'Book independent checks at the vehicle’s location.' },
]
const categoryEnabled = (category: typeof categories[number]) => category.photo === 'inspection' ? inspectionServiceEnabled : deliveryServiceEnabled
const relatedServices = [
    { title: 'Vehicle auctions', href: '/auctions/how-it-works', description: 'Free seller listings. Auction bidding is available to verified motor dealers only.', Icon: Gavel, enabled: true },
    { title: 'Vehicle finance', href: '/services/finance', description: 'Explore finance through participating vehicles and selected partners. Subject to approval.', Icon: Banknote, enabled: financeServiceEnabled },
    { title: 'Vehicle warranty', href: '/services/warranty', description: 'Explore available cover and vehicle-specific warranty quotes.', Icon: ShieldCheck, enabled: warrantyServiceEnabled },
]
export function TradeServicesHome() {
    return <div className="min-h-screen bg-[var(--bg-body)]">
        <PageJsonLd path="/auctions" title="Trade Exchange Automotive Services | CarMazium"
            description="Find verified vehicle delivery, collection, recovery and inspection businesses and compare estimates from their published prices."
            about={SEO_TRADEXCHANGE} type="CollectionPage"
            mainEntity={{ "@type": "ItemList", "@id": SEO_SITE + "/auctions#service-directory",
                name: "Trade Exchange automotive services",
                itemListElement: categories.filter(categoryEnabled).map((category, index) => ({ "@type": "ListItem", position: index + 1, url: SEO_SITE + category.href, name: category.title })) }} />
        <header className="relative isolate overflow-hidden bg-slate-950 text-white">
            <Image src="/assets/images/trade-exchange/delivery.webp" alt="" fill priority sizes="100vw" className="object-cover object-[65%_center]" />
            <div className="absolute inset-0 bg-gradient-to-b from-slate-950/95 via-slate-950/80 to-slate-950/90 lg:bg-gradient-to-r lg:from-slate-950 lg:via-slate-950/85 lg:to-slate-950/20" aria-hidden="true" />
            <div className="relative mx-auto flex max-w-7xl flex-col justify-center px-5 py-12 sm:px-8 sm:py-16 lg:min-h-[430px]">
                <p className="text-xs font-bold uppercase tracking-[0.22em] text-red-200 sm:text-sm">CarMazium | The motor trade. Connected.</p>
                <h1 className="mt-4 text-[clamp(2.4rem,7vw,4.8rem)] font-black font-heading leading-none tracking-tight">Trade<span className="text-red-400">X</span>change</h1>
                <p className="mt-4 max-w-xl text-2xl font-bold leading-tight sm:text-3xl">The professional marketplace for the motor trade.</p>
                <p className="mt-4 max-w-xl text-lg leading-relaxed text-slate-100">Find verified businesses, compare their prices and calculate your service cost. Get the job done with people you can trust.</p>
                <div className="mt-7 flex flex-wrap gap-3">
                    <a href="#request-services" className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-red-700 px-5 py-3 font-bold text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">Find a provider <ArrowRight size={18} aria-hidden="true" /></a>
                    <a href="#provider-business" className="inline-flex min-h-12 items-center rounded-xl border border-white/60 bg-slate-950/50 px-5 py-3 font-bold text-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">For service providers</a>
                </div>
            </div>
        </header>
        <div className="mx-auto max-w-7xl space-y-8 px-5 py-8 sm:px-8 sm:py-12">
            <div><p className="text-sm font-bold uppercase tracking-widest text-primary">Explore the marketplace</p><h2 className="mt-2 text-3xl font-black font-heading tracking-tight sm:text-4xl">What do you need today?</h2><p className="mt-2 text-[var(--text-secondary)]">Find. Compare. Calculate. Book.</p></div>
        <section id="request-services" aria-label="Automotive services" className="scroll-mt-24 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {categories.map((c, i) => {
            const enabled = categoryEnabled(c)
            const style = "group flex flex-col overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] shadow-sm transition-shadow hover:shadow-xl hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
            const content = <>
                <div className="relative aspect-[16/10] overflow-hidden bg-[var(--bg-input)]"><Image src={`/assets/images/trade-exchange/${c.photo}.webp`} alt="" fill sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 25vw" priority={i === 0} className="object-cover transition-transform duration-300 motion-safe:group-hover:scale-105" style={{ objectPosition: c.position }} /></div>
                <div className="flex flex-1 flex-col p-5"><h2 className="text-xl font-bold">{c.title}</h2><p className="mt-2 mb-5 text-[var(--text-secondary)] leading-relaxed">{c.description}</p><span className={"mt-auto flex min-h-12 items-center justify-center gap-2 rounded-xl px-3 py-3 font-bold " + (enabled ? "bg-primary text-white" : "bg-[var(--bg-input)] text-[var(--text-secondary)]")}>{enabled ? <>Browse Providers <ArrowRight size={17} aria-hidden="true" /></> : 'Temporarily unavailable'}</span></div>
</>
            return enabled ? <Link key={c.photo} href={c.href} className={style}>{content}</Link> : <article key={c.photo} className={style.replace(/\b(?:hover|focus-visible):[^ ]+/g, "").trim()}>{content}</article>
        })}
        </section>
            <section aria-label="Marketplace features" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[{ Icon: BadgeCheck, label: 'Verified businesses' }, { Icon: Calculator, label: 'Compare published prices' }, { Icon: ShieldCheck, label: 'Clear service terms' }].map(({Icon, label}) => {
                    return <div key={label} className="flex items-center gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2.5 sm:gap-3 sm:p-4"><Icon size={22} className="shrink-0 text-primary" aria-hidden="true" /><span className="font-semibold">{label}</span></div>
                })}
            </section>
            <section aria-label="How TradeXchange works" className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 sm:p-7">
                <h2 className="text-2xl font-heading font-bold">From finding a provider to booking</h2>
                <ol className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                    {[{ Icon: Search, title: 'Find', detail: 'Choose the right service.' }, { Icon: MapPin, title: 'Compare', detail: 'Check provider coverage and prices.' }, { Icon: Calculator, title: 'Calculate', detail: 'Enter your journey or inspection details.' }, { Icon: CheckCircle2, title: 'Book', detail: 'Booking opens when marketplace checkout is ready.' }].map(({Icon,title,detail}, index) => <li key={title} className="flex gap-3"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-input)] text-primary"><Icon size={22} aria-hidden="true" /></span><div><h3 className="font-bold">{index + 1}. {title}</h3><p className="mt-1 text-sm text-[var(--text-secondary)]">{detail}</p></div></li>)}
                </ol>
            </section>
            <section aria-labelledby="related-services-heading">
                <p className="text-sm font-bold uppercase tracking-widest text-primary">More from CarMazium</p>
                <h2 id="related-services-heading" className="mt-2 text-2xl font-heading font-bold sm:text-3xl">The complete motor trade network</h2>
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                    {relatedServices.map(({title,href,description,Icon,enabled}) => {
                        const content = <><span className="flex size-12 items-center justify-center rounded-xl bg-slate-800 text-white"><Icon size={24} aria-hidden="true" /></span><h3 className="mt-3 text-xl font-bold">{title}</h3><p className="mt-2 mb-4 text-sm leading-relaxed text-[var(--text-secondary)]">{description}</p><span className="mt-auto flex items-center justify-between gap-2 font-bold">{enabled ? <>Explore service <ArrowRight size={18} aria-hidden="true" /></> : 'Temporarily unavailable'}</span></>
                        const style = "flex min-w-0 flex-col rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5"
                        return enabled ? <Link key={href} href={href} className={style + " transition-shadow hover:border-primary hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"}>{content}</Link> : <article key={href} className={style}>{content}</article>
                    })}
                </div>
            </section>
            <TradeXchangeAccountActions paidJobsEnabled={false} />
        <section id="provider-business" className="scroll-mt-24 flex flex-col gap-5 rounded-2xl bg-slate-950 p-6 sm:p-8 text-white lg:flex-row lg:items-center lg:justify-between"><div className="max-w-3xl"><h2 className="text-2xl sm:text-3xl font-bold leading-tight">Your Business. Your Brand. Your Prices.<br /><span className="inline-block mt-2">9% supplier commission.</span></h2><p className="mt-4 text-lg text-slate-200">No bidding. No subscriptions. No unsuccessful lead charges.</p><p className="mt-1 text-lg text-slate-200">We earn when you earn.</p><p className="mt-3 text-sm text-slate-300">Under the planned terms, a £100 service costs the customer £103 including the 3% service charge. You receive £91 after commission. Refunds include the corresponding service charge. Existing jobs keep their agreed terms.</p></div><div className="shrink-0"><TradeXchangePartnerAction serviceActivation /></div></section>
        <p role="status" className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 text-sm text-[var(--text-secondary)]">Marketplace preview. Direct booking and checkout are not active. Category photographs illustrate services; they do not identify participating providers.</p>

        </div>
    </div>
}
