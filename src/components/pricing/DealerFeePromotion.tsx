import Link from 'next/link'
import { Gavel, ArrowRight } from 'lucide-react'
import { PRICING } from '@/lib/pricingConfig'
import { DealerCtaButton } from '@/components/features/DealerCtaButton'

/** One presentation of the existing standard fee, reused on recruitment pages. */
export function DealerFeePromotion({ primary = false }: { primary?: boolean }) {
    const Heading = primary ? 'h1' : 'h2'
    return <section aria-label="Flat auction buyer fee" className="overflow-hidden rounded-3xl bg-[#202733] p-6 text-white shadow-lg sm:p-10 lg:p-12">
        <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-center">
            <div>
                <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-rose-200"><Gavel size={16} /> CarMazium / Motor trade</p>
                <Heading className="mt-5 text-5xl font-black tracking-tight sm:text-7xl">£{PRICING.marketplace.auction.buyerFee}. Flat.</Heading>
                <p className="mt-4 text-xl font-bold sm:text-2xl">One standard auction buyer fee. Every vehicle value.</p>
                <p className="mt-3 max-w-xl text-base leading-7 text-slate-200">Buy more. Pay less in fees. Keep more profit.</p>
                <p className="mt-3 max-w-xl text-sm leading-6 text-slate-300">For winning verified dealers. Pay within 72 hours of winning. Vehicle purchase funds go directly to the seller.</p>
            </div>
            <div className="flex flex-col items-start gap-4">
                <DealerCtaButton />
                <Link href={primary ? '#compare-fees' : '/pricing/traders#compare-fees'} className="flex min-h-11 items-center gap-2 font-bold text-white underline underline-offset-4">Calculate your fee difference <ArrowRight size={16} /></Link>
                {primary && <Link href="/auctions/browse" className="flex min-h-11 items-center gap-2 font-semibold text-rose-200 underline underline-offset-4">Browse dealer auctions <ArrowRight size={16} /></Link>}
            </div>
        </div>
        <p className="mt-7 border-t border-white/20 pt-5 text-xs leading-5 text-slate-300">Standard fee; applicable account grants and terms still apply. Savings depend on the comparable fees you pay. Current pricing is not a permanent price guarantee.</p>
    </section>
}
