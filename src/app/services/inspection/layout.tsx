import type { Metadata } from "next"
import { PageJsonLd, SEO_SITE, SEO_TRADEXCHANGE } from "@/components/seo/PageJsonLd"
import { marketplaceExperienceEnabled } from "@/lib/tradeMarketplace"

const description = marketplaceExperienceEnabled
    ? "Browse verified vehicle inspection providers, review their published service scope and compare price estimates through CarMazium TradeXchange."
    : "Request pre-purchase, mechanical, cosmetic or multi-vehicle inspections and compare fixed-price quotes from approved inspection providers through CarMazium TradeXchange."

export const metadata: Metadata = {
    title: "Vehicle Inspections UK | Mechanical & Cosmetic Checks",
    description,
    alternates: { canonical: "/services/inspection" },
    openGraph: {
        title: "Vehicle Inspections UK | Mechanical & Cosmetic Checks | CarMazium",
        description,
        url: "/services/inspection",
        type: "website",
    },
    twitter: {
        title: "Vehicle Inspections UK | Mechanical & Cosmetic Checks | CarMazium",
        description,
    },
}

export default function InspectionLayout({ children }: { children: React.ReactNode }) {
    return (
        <>
            <PageJsonLd
                path="/services/inspection"
                title="Vehicle Inspections UK | Mechanical & Cosmetic Checks | CarMazium"
                description={metadata.description as string}
                crumbs={[
                    { label: "Home", path: "/" },
                    { label: "TradeXchange", path: "/auctions" },
                    { label: "Vehicle inspection", path: "/services/inspection" },
                ]}
                mainEntity={{
                    "@type": "Service",
                    "@id": SEO_SITE + "/services/inspection#service",
                    name: "Vehicle inspection",
                    serviceType: "Vehicle inspection",
                    description: metadata.description,
                    url: SEO_SITE + "/services/inspection",
                    broker: { "@id": SEO_SITE + "/#organization" },
                    brand: { "@id": SEO_TRADEXCHANGE },
                    areaServed: { "@type": "Country", name: "United Kingdom" },
                }}
            />
            {children}
        </>
    )
}
