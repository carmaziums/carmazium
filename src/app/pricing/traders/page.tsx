import { MotorwayFeeComparison } from '@/components/pricing/MotorwayFeeComparison'
import { BlogTopicGuides } from "@/components/blog/BlogTopicGuides"
import type { Metadata } from "next"
import Link from "next/link"
import {
    ArrowLeft,
    Gavel,
    Lock,
    ShoppingBag,
    Sparkles,
} from "lucide-react"
import { PRICING } from "@/lib/pricingConfig"
import { PageJsonLd, SEO_SITE } from "@/components/seo/PageJsonLd"
import { DealerCtaButton } from "@/components/features/DealerCtaButton"
import { Button } from "@/components/ui/Button"
import { DealerFeePromotion } from "@/components/pricing/DealerFeePromotion"
import { DealerSavingsCalculator } from "@/components/pricing/DealerSavingsCalculator"

export const metadata: Metadata = {
    title: "Flat Auction Buyer Fee | Trader Pricing",
    description: "One standard flat auction buyer fee at every vehicle value. Compare your buyer fees and join CarMazium with one verified Partner Account.",
    // Without these the page inherits /pricing's canonical and is dropped from search as a duplicate.
    alternates: { canonical: "/pricing/traders" },
    openGraph: {
        title: "Trader & Partner Pricing | CarMazium",
        description: "One standard flat auction buyer fee at every vehicle value. Compare your buyer fees and join CarMazium with one verified Partner Account.",
        url: "/pricing/traders",
        type: "website",
    },
}


export default function TraderPricingPage() {
    const auction = PRICING.marketplace.auction

    return (
        <div className="min-h-screen pb-24 pt-6">
            <PageJsonLd
                path="/pricing/traders"
                title="CarMazium Trader & Partner Pricing"
                crumbs={[
                    { label: "Home", path: "/" },
                    { label: "Pricing", path: "/pricing" },
                    { label: "Trader Pricing", path: "/pricing/traders" },
                ]}
                mainEntity={{
                    "@type": "Service", "@id": SEO_SITE + "/pricing/traders#service",
                    name: "Verified motor trader auction access",
                    provider: { "@id": SEO_SITE + "/#organization" },
                    areaServed: { "@type": "Country", name: "United Kingdom" },
                    offers: {
                        "@type": "Offer", name: "Winning dealer auction fee",
                        price: PRICING.marketplace.auction.buyerFee.toFixed(2),
                        priceCurrency: "GBP",
                        description: "Charged to a verified dealer only when winning an auction, subject to any applicable account grants.",
                    },
                }}
            />
            <div className="container mx-auto max-w-6xl px-5 pt-8"><DealerFeePromotion primary /></div>

            <section aria-label="Three dealer benefits" className="container mx-auto grid max-w-6xl grid-cols-1 gap-3 px-5 py-5 sm:grid-cols-3">
                {[
                    {price:`£${auction.buyerFee}`,title:'Flat auction buyer fee',detail:'Winning verified dealer · every vehicle value',colour:'bg-rose-50 text-rose-950',Icon:Gavel},
                    {price:`£${PRICING.marketplace.retail.buyerFee}`,title:'Retail buyer fee',detail:'Buy directly from the seller',colour:'bg-emerald-50 text-emerald-950',Icon:ShoppingBag},
                    {price:`From £${PRICING.listing.basic.price}`,title:'Retail vehicle listings',detail:'One-off · advertised until sold',colour:'bg-blue-50 text-blue-950',Icon:Sparkles},
                ].map(({price,title,detail,colour,Icon})=><article key={title} className={`flex items-start gap-3 rounded-2xl p-4 ${colour}`}><Icon size={22} aria-hidden="true" className="mt-1 shrink-0"/><div><p className="text-2xl font-black">{price}</p><h2 className="mt-1 font-bold">{title}</h2><p className="mt-1 text-xs leading-5">{detail}</p></div></article>)}
            </section>

            <div className="container mx-auto max-w-6xl px-5 pb-7"><DealerSavingsCalculator /></div>
            <div className="container mx-auto max-w-6xl px-5 pb-7"><MotorwayFeeComparison /></div>

            <section className="container mx-auto px-5 pb-7">
                <div className="mx-auto max-w-5xl rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] md:p-6">
                    <div className="grid gap-8 md:grid-cols-[1fr_auto] md:items-center">
                        <div>
                            <div className="mb-3 flex items-center gap-2 text-primary">
                                <Sparkles size={18} />
                                <span className="text-xs font-black uppercase tracking-[0.14em]">Partner Account</span>
                            </div>
                            <h2 className="text-2xl font-black">One business account for your CarMazium services.</h2>
                            <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--text-muted)]">
                                Verified Traders use a Partner Account for auction bidding and approved business capabilities. Trader verification is required before auction bidding is enabled.
                            </p>
                        </div>
                        <DealerCtaButton />
                    </div>
                </div>
            </section>

            <section className="container mx-auto px-5 pb-16">
                <div className="mx-auto max-w-5xl rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6 md:p-8">
                    <div className="flex items-start gap-3">
                        <Lock size={18} className="mt-0.5 shrink-0 text-primary" />
                        <div className="text-sm leading-6 text-[var(--text-muted)]">
                            <p>
                                <strong className="text-[var(--text-primary)]">Vehicle money does not pass through CarMazium.</strong> The winning verified dealer pays the standard auction fee within 72 hours; seller contact and deal details unlock after payment. The auction fee above is CarMazium&apos;s platform fee; the agreed vehicle purchase price is paid directly to the seller.
                            </p>
                        </div>
                    </div>
                </div>
            </section>

            <section className="container mx-auto px-5">
                <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-5 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-7 md:flex-row md:items-center">
                    <div>
                        <p className="text-xs font-black uppercase tracking-[0.14em] text-[var(--text-muted)]">Not a motor trader?</p>
                        <h2 className="mt-2 text-xl font-black">See customer pricing instead.</h2>
                        <p className="mt-2 text-sm text-[var(--text-muted)]">Customer pricing covers selling by auction, £1 retail listings and retail buying.</p>
                    </div>
                    <Button asChild variant="outline">
                        <Link href="/pricing"><ArrowLeft size={16} /> Customer Pricing</Link>
                    </Button>
                </div>
            </section>
            <div className="container mx-auto max-w-5xl px-5"><BlogTopicGuides dealersOnly /></div>
        </div>
    )
}
