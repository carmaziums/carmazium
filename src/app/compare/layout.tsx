import type { Metadata } from "next"
import { PageJsonLd } from "@/components/seo/PageJsonLd"
import styles from "./compare-responsive.module.css"

export const metadata: Metadata = {
    title: "Compare Used Cars Side by Side UK",
    // A personal selection workspace is useful to visitors but not a fixed result page.
    robots: { index: false, follow: true },
    description:
        "Compare used cars side by side on CarMazium, including vehicle specifications, prices, mileage and features to help choose the right car.",
    keywords: [
        "compare used cars UK",
        "car comparison UK",
        "compare car prices",
        "compare car specifications",
        "used car comparison",
        "CarMazium compare cars",
    ],
    alternates: {
        canonical: "/compare",
    },
    openGraph: {
        title: "Compare Used Cars Side by Side UK | CarMazium",
        description:
            "Compare vehicle specifications, prices, mileage and features side by side on CarMazium.",
        url: "/compare",
        type: "website",
    },
}

export default function CompareLayout({ children }: { children: React.ReactNode }) {
    return <><PageJsonLd path="/compare" title="Compare Used Cars Side by Side UK" description={metadata.description as string} /><div className={styles.compareRoute}>{children}</div></>
}
