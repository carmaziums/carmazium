import Link from 'next/link'
import { Gavel, ArrowRight } from 'lucide-react'
import { PRICING } from '@/lib/pricingConfig'
import { DealerCtaButton } from '@/components/features/DealerCtaButton'

/** One presentation of the existing standard fee, reused on recruitment pages. */
export function DealerFeePromotion({ primary = false }: { primary?: boolean }) {
    const Heading = primary ? 'h1' : 'h2'
    return <section aria-label="Flat auction buyer fee" className="overflow-hidden rounded-3xl bg-[#202733] p-5 text-white shadow-lg sm:p-7 lg:p-8">
        <div className="grid gap-4 sm:gap-6 lg:grid-cols-[1fr_auto] lg:items-center">
            <div>
                <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-rose-200"><Gavel size={16} /> CarMazium / Motor trade</p>
                <Heading className="mt-3 text-5xl sm:mt-5 font-black tracking-tight sm:text-7xl">£{PRICING.marketplace.auction.buyerFee}. Flat.</Heading>
                <p className="mt-3 text-xl font-bold sm:text-2xl">One standard auction buyer fee. Every vehicle value.</p>
                <p className="mt-2 max-w-xl text-sm leading-6 sm:text-base sm:leading-7 text-slate-200">Buy more. Pay less in fees. Keep more profit.</p>
                <p className="mt-3 max-w-xl text-sm leading-6 text-slate-300">For winning verified dealers. Pay within 72 hours of winning. Vehicle purchase funds go directly to the seller.</p>
            </div>
            <div className="flex flex-col items-start gap-2 sm:gap-4">
                <DealerCtaButton />
                <div className="flex flex-wrap gap-x-5 gap-y-1 lg:flex-col lg:gap-4">
                <Link href={primary ? '#compare-fees' : '/pricing/traders#compare-fees'} className="flex min-h-11 items-center gap-2 text-sm font-bold text-white underline sm:text-base underline-offset-4">Compare buyer fees <ArrowRight size={16} /></Link>
                {primary && <Link href="/auctions/browse" className="flex min-h-11 items-center gap-2 text-sm font-semibold text-rose-200 underline sm:text-base underline-offset-4">Browse auctions <ArrowRight size={16} /></Link>}
                </div>
            </div>
        </div>
        <p className="mt-5 border-t border-white/20 pt-3 text-xs leading-5 text-slate-300">Standard fee; applicable account grants and terms still apply. Savings depend on the comparable fees you pay. Current pricing is not a permanent price guarantee.</p>
    </section>
}
