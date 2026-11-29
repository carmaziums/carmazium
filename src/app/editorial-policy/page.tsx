import type { Metadata } from "next"
import Link from "next/link"
import { PageJsonLd } from "@/components/seo/PageJsonLd"

export const metadata: Metadata = {
    title: "About Our Guides, Sources and Corrections",
    description: "Who publishes CarMazium's automotive guides, how to use their sources, our commercial interests and how to report an error.",
    alternates: { canonical: "https://www.carmazium.com/editorial-policy" },
}

export default function EditorialPolicyPage() {
    return <div className="min-h-screen px-5 pb-24 pt-28">
        <PageJsonLd path="/editorial-policy" title="About Our Guides, Sources and Corrections" />
        <article className="mx-auto max-w-3xl space-y-9 text-base leading-8 text-[var(--text-secondary)]">
            <header>
                <Link href="/blog" className="text-primary underline underline-offset-4">Automotive insights and guides</Link>
                <h1 className="mt-5 text-3xl font-bold leading-tight text-[var(--text-primary)] sm:text-4xl">About our guides, sources and corrections</h1>
                <p className="mt-5">CarMazium publishes practical information for UK car buyers, sellers and motor traders. Use our guides to prepare questions, compare options and understand the steps in a vehicle transaction.</p>
                <p className="mt-3 text-sm">Policy published: 29 November 2026</p>
            </header>
            <section className="space-y-3">
                <h2 className="text-2xl font-bold text-[var(--text-primary)]">Who is speaking?</h2>
                <p>The “CarMazium Team” byline identifies content published on behalf of the CarMazium marketplace. It is a team attribution, not a claim that a named mechanic, solicitor, accountant or independent journalist has inspected a vehicle or approved the article.</p>
                <p>CarMazium operates the marketplace described in these guides. We have a commercial interest when readers choose our paid listings or other platform services. Our comparisons of selling and advertising options should be read with that relationship in mind.</p>
                <p><Link href="/about" className="text-primary underline underline-offset-4">About CarMazium</Link> explains our role. The <Link href="/pricing" className="text-primary underline underline-offset-4">pricing page</Link> and <Link href="/terms" className="text-primary underline underline-offset-4">terms</Link> set out the current platform offer and conditions.</p>
            </section>
            <section className="space-y-3">
                <h2 className="text-2xl font-bold text-[var(--text-primary)]">Use the evidence behind a guide</h2>
                <p>Follow an article’s source links when a decision depends on a rule, price or technical claim. Official instructions, a provider’s written terms and the documents for your particular vehicle are more useful than a general summary on their own.</p>
                <ul className="list-disc space-y-2 pl-6">
                    <li>For keeper changes, vehicle tax and MOT records, start with the relevant GOV.UK or DVLA service linked in the guide.</li>
                    <li>For an auction or finance agreement, read that provider’s actual conditions, fees and deadlines. An illustrative example is not a quote or credit offer.</li>
                    <li>For condition or repair questions, obtain an assessment of the actual car. A symptom described in an article does not diagnose a fault.</li>
                    <li>For tax, consumer-rights or estate questions, check the current official source and obtain qualified advice where your circumstances need it. Rules can differ across UK nations.</li>
                </ul>
                <p>The publication and update dates help you judge when a guide was prepared. They do not mean every linked source, market price or regulation has been checked again today. Calculations and scenarios marked as examples are illustrative, not evidence of achieved sale prices or guaranteed earnings.</p>
            </section>
            <section className="space-y-3">
                <h2 className="text-2xl font-bold text-[var(--text-primary)]">Listings, images and advertising</h2>
                <p>Vehicle listings contain information and photographs supplied by sellers, together with any separately identified vehicle data. They are distinct from our editorial guides. A listing, an account verification or a general buying guide does not replace checking a car’s identity, condition, ownership and history before buying.</p>
                <p>Guide cover artwork illustrates a topic. Unless stated otherwise, it is not a photograph of a car we inspected or evidence of a test, customer result or real transaction.</p>
                <p>Display advertisements are labelled “Advertisement”. An advertisement or a business spotlight is not a guarantee of that advertiser’s product or service. Check the provider and its offer directly before committing.</p>
            </section>
            <section className="space-y-3">
                <h2 className="text-2xl font-bold text-[var(--text-primary)]">Report an error or outdated information</h2>
                <p>Email <a href="mailto:info@carmazium.com?subject=Guide%20correction" className="text-primary underline underline-offset-4">info@carmazium.com</a> with the article URL, the wording you believe is wrong, and a source or explanation for the correction. Include the relevant provider or UK nation where that affects the answer. Do not send bank details, passwords or identity documents.</p>
                <p>Corrections should address the underlying claim and any related examples. When a material correction is made, the article should explain the change and show an updated date. If you are reporting a vehicle listing or account problem instead, use <Link href="/report-problem" className="text-primary underline underline-offset-4">Report a problem</Link> so it can be handled in the right context.</p>
            </section>
            <section className="space-y-3">
                <h2 className="text-2xl font-bold text-[var(--text-primary)]">Choose your next step</h2>
                <p>Use the <Link href="/blog" className="text-primary underline underline-offset-4">guide topics</Link> to research a question, <Link href="/used-car-types" className="text-primary underline underline-offset-4">compare body types</Link> before browsing, or read <Link href="/how-it-works" className="text-primary underline underline-offset-4">how the marketplace works</Link> before listing a car. These resources are available without an account.</p>
            </section>
        </article>
    </div>
}
