import { TradeServicesHome } from "@/components/tradexchange/marketplace/TradeServicesHome"
import { marketplaceExperienceEnabled } from "@/lib/tradeMarketplace"
import Link from "next/link"
import Image from "next/image"
import { ArrowRight, Banknote, Building2, ClipboardCheck, Gavel, ShieldCheck, Truck, type LucideIcon } from "lucide-react"
import { PageJsonLd, SEO_SITE, SEO_TRADEXCHANGE } from "@/components/seo/PageJsonLd"
import { TradeXchangeAccountActions, TradeXchangePartnerAction } from "@/components/tradexchange/TradeXchangeAccountActions"
import { deliveryServiceEnabled, inspectionServiceEnabled, financeServiceEnabled, warrantyServiceEnabled } from "@/lib/featureFlags"

type Service = {
    title: string; description: string; href: string; cta: string; icon: LucideIcon;
    tone: string; enabled: boolean; detail: string; photo?: string;
}

// Customer services are the primary navigation, not provider registration.
const services: Service[] = [
    { title: "Vehicle auctions", description: "Sell your vehicle through a free dealer auction, or browse live auctions as a verified motor trader.", href: "/auctions/how-it-works", cta: "Explore auctions", icon: Gavel, photo: "/assets/images/live-auction-hero.webp", tone: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-200", enabled: true, detail: "Free seller listing · Verified dealer bidding" },
    { title: "Vehicle transport", description: "Arrange delivery, collection or recovery for one vehicle or several. Compare fixed-price quotes from approved transport providers.", href: "/services/delivery", cta: "Get transport quotes", icon: Truck, photo: "/assets/images/trade-exchange/delivery.webp", tone: "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200", enabled: deliveryServiceEnabled, detail: "Delivery · Collection · Recovery" },
    { title: "Vehicle inspections", description: "Request an independent vehicle inspection and compare quotes from approved inspection businesses.", href: "/services/inspection", cta: "Request an inspection", icon: ClipboardCheck, photo: "/assets/images/trade-exchange/inspection.webp", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200", enabled: inspectionServiceEnabled, detail: "Pre-purchase and condition checks" },
    { title: "Vehicle finance", description: "Start from a participating vehicle listing and continue your application with the selected finance provider. Subject to status and approval.", href: "/services/finance", cta: "Explore finance", icon: Banknote, tone: "bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-200", enabled: financeServiceEnabled, detail: "Finance application with a selected partner" },
    { title: "Vehicle warranty", description: "Choose available cover, see your warranty quote and order online. Cover is confirmed after issuance.", href: "/services/warranty", cta: "Get a warranty quote", icon: ShieldCheck, tone: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200", enabled: warrantyServiceEnabled, detail: "Vehicle-specific cover options" },
]

const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-body)]"
const panel = "rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)]"

function ServiceCard({ service }: { service: Service }) {
    const Icon = service.icon
    const body = <>
                <div className="relative isolate flex aspect-[16/7] items-end overflow-hidden rounded-xl bg-slate-950 p-4 text-white sm:aspect-[16/8]">
            {service.photo ? <Image src={service.photo} alt="" fill sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 33vw" className="object-cover transition-transform duration-500 motion-safe:group-hover:scale-105" /> : <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-slate-800 via-slate-950 to-red-950" />}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-transparent" aria-hidden="true" />
            <span className={"relative flex size-12 shrink-0 items-center justify-center rounded-xl shadow-lg " + service.tone}><Icon size={25} aria-hidden="true" /></span>
            {!service.photo && <Icon size={100} strokeWidth={0.75} className="absolute right-5 top-3 text-white/20" aria-hidden="true" />}
        </div>
        <h3 className="mt-4 text-xl font-bold font-heading leading-snug text-[var(--text-primary)]">{service.title}</h3>
        <p className="mt-2 text-base leading-7 text-[var(--text-secondary)]">{service.description}</p>
        <p className="mt-4 text-base leading-7 text-[var(--text-secondary)]">{service.detail}</p>
        <span className="mt-auto pt-5 flex items-center justify-between gap-2 font-bold text-base">
            {service.enabled ? <><span className="text-red-700 dark:text-red-300">{service.cta}</span><ArrowRight size={20} className="shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" /></> : <span className="text-[var(--text-muted)]">Temporarily unavailable</span>}
        </span>
    </>
    return <li className="min-w-0 h-full">
        {service.enabled
            ? <Link href={service.href} className={panel + " " + focus + " group flex h-full flex-col p-3 sm:p-4 shadow-sm transition-shadow hover:shadow-xl hover:border-primary"}>{body}</Link>
            : <article className={panel + " flex h-full flex-col p-3 sm:p-4"}>{body}</article>}
    </li>
}

export default function TradeXchangePage() {
    if (marketplaceExperienceEnabled) return <TradeServicesHome />
    const paidJobsEnabled = deliveryServiceEnabled || inspectionServiceEnabled
    return <div className="min-h-screen bg-[var(--bg-body)]">
        <PageJsonLd path="/auctions" title="TradeXchange Car Auctions & Vehicle Services UK | CarMazium"
            description="Vehicle auctions, delivery, collection, recovery, inspections, finance and warranty services across the UK."
            about={SEO_TRADEXCHANGE} type="CollectionPage"
            mainEntity={{ "@type": "ItemList", "@id": SEO_SITE + "/auctions#service-directory",
                name: "TradeXchange vehicle auctions and services",
                itemListElement: services.filter(service => service.enabled).map((service, index) => ({ "@type": "ListItem", position: index + 1, url: SEO_SITE + service.href, name: service.title })) }} />
        <section className="relative isolate overflow-hidden bg-slate-950 text-white">
            <Image src="/assets/images/live-auction-hero.webp" alt="" fill priority sizes="100vw" className="object-cover object-[65%_center] opacity-90" />
            <div className="absolute inset-0 bg-gradient-to-b from-slate-950/95 via-slate-950/80 to-slate-950/90 lg:bg-gradient-to-r lg:from-slate-950 lg:via-slate-950/90 lg:to-slate-950/25" aria-hidden="true" />
            <div className="relative mx-auto grid max-w-7xl gap-8 px-5 py-12 sm:px-8 sm:py-16 lg:min-h-[420px] lg:grid-cols-2 lg:items-center lg:gap-12">
                <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-[0.22em] text-red-200 sm:text-sm">CarMazium | The motor trade. Connected.</p>
                    <h1 className="mt-4 text-[clamp(2.4rem,7vw,4.8rem)] font-heading font-black tracking-tight leading-none"><span>Trade<span className="text-red-400">X</span>change</span></h1><p className="mt-4 text-2xl font-bold leading-tight sm:text-3xl">The professional marketplace for the motor trade.</p>
                    <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-100">Sell your vehicle, buy at auction as a verified motor trader, or find the vehicle services you need.</p>
                    <div className="mt-6 grid grid-cols-2 gap-3 sm:flex">
                        <a href="#tradexchange-areas" className="inline-flex min-h-12 items-center justify-center rounded-xl bg-red-700 px-3 py-3 text-center font-bold text-white hover:bg-red-800 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white sm:px-5">I need a service</a>
                        <a href="#business-partnerships" className="inline-flex min-h-12 items-center justify-center rounded-xl border border-slate-300 px-3 py-3 text-center font-semibold text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white sm:px-5">I provide services</a>
                    </div>
                    <a href="#tradexchange-fees" className="mt-4 inline-flex min-h-12 items-center font-semibold text-white underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">See fees and how it works</a>
                </div>

            </div>
        </section>

        <section id="tradexchange-areas" aria-labelledby="services-heading" className="mx-auto max-w-7xl scroll-mt-24 px-5 py-10 sm:px-8 sm:py-14">
            <h2 id="services-heading" className="text-3xl font-heading font-bold tracking-tight sm:text-4xl">What can we help you with?</h2>
            <p className="mt-3 max-w-2xl text-base leading-7 text-[var(--text-secondary)]">Choose the service you need. Each service has its own clear process and terms.</p>
            <ul className="mt-7 grid auto-rows-fr grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {services.map(service => <ServiceCard key={service.href} service={service} />)}
                <li className="min-w-0 h-full"><a href="#business-partnerships" className={panel + " " + focus + " group flex h-full flex-col p-3 sm:p-4 shadow-sm transition-shadow hover:shadow-xl hover:border-primary"}>
                    <span className="flex size-12 items-center justify-center rounded-xl bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100"><Building2 size={25} aria-hidden="true" /></span>
                    <h3 className="mt-4 text-xl font-bold font-heading text-[var(--text-primary)]">Business partnerships</h3>
                    <p className="mt-2 text-base leading-7 text-[var(--text-secondary)]">Join CarMazium as a motor trader or service provider, or discuss a specialist integration with our team.</p>
                    <p className="mt-4 text-base leading-7 text-[var(--text-secondary)]">One Partner Account for eligible trading and paid services</p>
                    <span className="mt-auto flex items-center justify-between gap-2 pt-5 font-bold text-red-700 dark:text-red-300">Explore partnerships <ArrowRight size={20} className="shrink-0" aria-hidden="true" /></span>
                </a></li>
            </ul>
            <TradeXchangeAccountActions paidJobsEnabled={deliveryServiceEnabled || inspectionServiceEnabled} />
                {paidJobsEnabled && <aside aria-labelledby="provider-share-heading" className="mt-8 max-w-3xl rounded-2xl border border-[var(--border-default)] bg-white p-6 text-slate-950 shadow-sm sm:p-8">
                    <h2 id="provider-share-heading" className="text-xl font-heading font-bold">Find work for your automotive business</h2>
                    <p className="mt-3 text-base leading-7 text-slate-700">Quote for approved transport or inspection work through CarMazium.</p>
                    <dl className="mt-5 grid grid-cols-2 gap-4 border-y border-slate-200 py-5">
                        <div><dt className="text-base font-semibold text-slate-700">Your share</dt><dd className="mt-2 text-5xl font-black tracking-tight text-red-700">91%</dd></div>
                        <div><dt className="text-base font-semibold text-slate-700">Platform fee</dt><dd className="mt-2 text-5xl font-black tracking-tight">9%</dd></div>
                    </dl>
                    <p className="mt-4 text-base leading-7 text-slate-700">For completed paid transport and inspection jobs. Service approval and payment-release terms apply.</p>
                    <TradeXchangePartnerAction guestLabel="Become a service provider" />
                </aside>}
        </section>

        <section id="tradexchange-fees" aria-labelledby="fees-heading" className="scroll-mt-24 border-b border-[var(--border-default)] bg-[var(--bg-card)]">
            <div className="mx-auto max-w-7xl px-5 py-8 sm:px-8 sm:py-10">
                <h2 id="fees-heading" className="text-2xl font-heading font-bold sm:text-3xl">Know the cost before you start</h2>
                <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
                    <article className="min-w-0 border-l-4 border-red-700 pl-5">
                        <h3 className="text-base font-bold">Auction sellers</h3>
                        <p className="mt-2 text-4xl font-black tracking-tight">FREE</p>
                        <p className="mt-2 text-base leading-7 text-[var(--text-secondary)]">List your vehicle in a dealer auction with no seller listing fee.</p>
                        <Link href="/auctions/how-it-works" className={focus + " mt-2 inline-flex min-h-12 items-center font-bold text-red-700 underline underline-offset-4 dark:text-red-300"}>How auctions work</Link>
                    </article>
                    <article className="min-w-0 border-l-4 border-[var(--border-default)] pl-5">
                        <h3 className="text-base font-bold">Winning motor traders</h3>
                        <p className="mt-2 text-4xl font-black tracking-tight">£125</p>
                        <p className="mt-2 text-base leading-7 text-[var(--text-secondary)]">Buyer fee per auction won, due within 72 hours. Vehicle price paid separately to the seller.</p>
                        <Link href="/pricing/traders" className={focus + " mt-2 inline-flex min-h-12 items-center font-bold text-red-700 underline underline-offset-4 dark:text-red-300"}>See trader pricing</Link>
                    </article>
                    <article className="min-w-0 border-l-4 border-[var(--border-default)] pl-5">
                        <h3 className="text-base font-bold">Account verification</h3>
                        <p className="mt-2 text-4xl font-black tracking-tight">£1 <span className="text-base font-semibold tracking-normal">one time</span></p>
                        <p className="mt-2 text-base leading-7 text-[var(--text-secondary)]">Reused when you add services to your Partner Account. Not a new charge for each service.</p>
                        <Link href="/become-a-partner" className={focus + " mt-2 inline-flex min-h-12 items-center font-bold text-red-700 underline underline-offset-4 dark:text-red-300"}>See joining requirements</Link>
                    </article>
                    {paidJobsEnabled && <article className="min-w-0 border-l-4 border-[var(--border-default)] pl-5">
                        <h3 className="text-base font-bold">Transport &amp; inspection customers</h3>
                        <p className="mt-2 text-3xl font-black tracking-tight">Your quote</p>
                        <p className="mt-2 text-base leading-7 text-[var(--text-secondary)]">Compare fixed-price quotes. Review the work and total before accepting and paying.</p>
                        <a href="#request-services" className={focus + " mt-2 inline-flex min-h-12 items-center font-bold text-red-700 underline underline-offset-4 dark:text-red-300"}>See the booking steps</a>
                    </article>}
                </div>
            </div>
        </section>

        {(deliveryServiceEnabled || inspectionServiceEnabled) && <section id="request-services" aria-labelledby="jobs-heading" className="scroll-mt-24 border-y border-[var(--border-default)] bg-[var(--bg-card)]">
            <div className="mx-auto max-w-7xl px-5 py-10 sm:px-8 sm:py-14">
                <h2 id="jobs-heading" className="text-2xl font-heading font-bold sm:text-3xl">How transport and inspection requests work</h2>
                <ol className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-3">
                    {[["Request a service", "Tell us about your vehicle, location and the work you need."], ["Compare and choose", "Approved providers may send fixed-price quotes. Review the scope and price before accepting."], ["Pay and track", "Pay for the service through CarMazium, track progress and review completion under the service payment terms."]].map(([title, description], index) => <li key={title} className="flex gap-4">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--bg-input)] text-lg font-bold" aria-hidden="true">{index + 1}</span>
                        <div><h3 className="font-bold text-lg">{title}</h3><p className="mt-1 text-base leading-7 text-[var(--text-secondary)]">{description}</p></div>
                    </li>)}
                </ol>
                <div className="mt-6 flex flex-wrap gap-3">{deliveryServiceEnabled && <Link href="/services/delivery/new" className="inline-flex min-h-12 items-center rounded-xl bg-red-700 px-5 py-3 font-bold text-white hover:bg-red-800">Request transport</Link>}{inspectionServiceEnabled && <Link href="/services/inspection/new" className="inline-flex min-h-12 items-center rounded-xl border border-[var(--border-default)] px-5 py-3 font-bold hover:bg-[var(--bg-input)]">Request inspection</Link>}</div>
                <p className="mt-6 text-base leading-7 text-[var(--text-secondary)]">Service availability depends on suitable providers. Vehicle purchase funds are paid directly between buyer and seller, separately from paid service jobs.</p>
            </div>
        </section>}

        <section id="business-partnerships" aria-labelledby="business-heading" className="mx-auto max-w-7xl scroll-mt-24 px-5 py-10 sm:px-8 sm:py-14">
            <h2 id="business-heading" className="text-3xl font-heading font-bold tracking-tight">Grow your automotive business</h2>
            <p className="mt-3 max-w-3xl text-base leading-7 text-[var(--text-secondary)]">Choose the route that matches your business. No separate account is needed for each eligible service.</p>
            <div className="mt-6 grid gap-4 lg:grid-cols-2">
                <article className={panel + " p-5 sm:p-7"}>
                    <h3 className="text-xl font-heading font-bold">Motor traders and paid service providers</h3>
                    <p className="mt-3 text-base leading-7 text-[var(--text-secondary)]">Use one Partner Account for trading and apply for delivery, collection, recovery or inspection services. Each service requires approval before you can quote.</p>
                    {paidJobsEnabled && <div className="mt-5 rounded-xl bg-[var(--bg-input)] p-5">
                        <h4 className="text-lg font-bold">A £100 service job, explained</h4>
                        <dl className="mt-4 space-y-3 text-lg">
                            <div className="flex flex-wrap justify-between gap-x-4"><dt>Customer pays</dt><dd className="font-bold">£100</dd></div>
                            <div className="flex flex-wrap justify-between gap-x-4"><dt>CarMazium fee (9%)</dt><dd className="font-bold">£9</dd></div>
                            <div className="flex flex-wrap justify-between gap-x-4 border-t border-[var(--border-default)] pt-3"><dt className="font-bold">Provider share (91%)</dt><dd className="text-3xl font-black text-red-700 dark:text-red-300">£91</dd></div>
                        </dl>
                        <p className="mt-4 text-base leading-7 text-[var(--text-secondary)]">Illustrative split of an agreed £100 job total, before your own business costs and taxes. This is your share, not profit. Applicable VAT treatment is shown on the platform or invoice.</p>
                        <p className="mt-3 text-base leading-7 text-[var(--text-secondary)]">Payment release follows completion and confirmation under the service terms. Refunds or disputes can affect the amount or timing. Bank payout timing depends on Stripe.</p>
                    </div>}
                    <TradeXchangePartnerAction guestLabel="Become a service provider" />
                </article>
                <article className={panel + " p-5 sm:p-7"}>
                    <h3 className="text-xl font-heading font-bold">Finance, warranty and insurance businesses</h3>
                    <p className="mt-3 text-base leading-7 text-[var(--text-secondary)]">These partnerships are arranged directly with CarMazium. Contact our team to discuss products, integration and requirements. They are not paid-job applications.</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                        {["finance", "warranty", "insurance"].map(topic => <Link key={topic} href={"/contact?topic=" + topic + "-partnership"} className={focus + " inline-flex min-h-12 items-center gap-2 rounded-lg border border-[var(--border-default)] px-4 py-2 font-semibold capitalize hover:bg-[var(--bg-input)]"}>{topic} partnership <ArrowRight size={16} aria-hidden="true" /></Link>)}
                    </div>
                </article>
            </div>
            {paidJobsEnabled && <div className="mt-8">
                <h3 className="text-2xl font-heading font-bold">From joining to your first service job</h3>
                <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {[
                        ["Create your account", "Use one Partner Account for your business. Already registered? Continue with your existing account."],
                        ["Complete verification", "Add your business details and complete the one-time £1 account verification. It is reused when you add services."],
                        ["Get service approval", "Provide the documents and insurance required for your chosen work and set up business payouts."],
                        ["Quote for work", "Once approved, review available jobs and submit fixed-price quotes for work you can fulfil. Jobs are not guaranteed."],
                        ["Complete the job", "When your quote is accepted and payment is confirmed, carry out the agreed work and record completion."],
                        ["Receive your share", "The 91% provider share is released to your business payout account under the service payment terms."],
                    ].map(([title, description], index) => <li key={title} className={panel + " flex gap-4 p-5"}>
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--bg-input)] font-bold" aria-hidden="true">{index + 1}</span>
                        <div className="min-w-0"><h4 className="text-lg font-bold">{title}</h4><p className="mt-2 text-base leading-7 text-[var(--text-secondary)]">{description}</p></div>
                    </li>)}
                </ol>
                <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2">
                    <Link href="/become-a-partner" className={focus + " inline-flex min-h-12 items-center font-bold text-red-700 underline underline-offset-4 dark:text-red-300"}>Check documents and insurance requirements</Link>
                    <Link href="/terms" className={focus + " inline-flex min-h-12 items-center font-semibold underline underline-offset-4"}>Read the terms and conditions</Link>
                </div>
            </div>}
            <Link href="/business-spotlight" className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-xl border border-[var(--border-default)] px-5 py-3 font-semibold hover:bg-[var(--bg-input)]">Explore Business Spotlight <ArrowRight size={18} aria-hidden="true" /></Link>
        </section>
    </div>
}
