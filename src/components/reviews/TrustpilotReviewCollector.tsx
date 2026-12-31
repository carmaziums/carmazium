"use client"

import Script from "next/script"
import { useRef, useState } from "react"
import { TRUSTPILOT } from "@/lib/trustpilot"

type TrustpilotWindow = Window & {
    Trustpilot?: { loadFromElement: (element: HTMLElement, forceReload: boolean) => void }
}

export function TrustpilotReviewCollector() {
    const collectorRef = useRef<HTMLDivElement>(null)
    const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle")

    function initialiseCollector() {
        const collector = collectorRef.current
        const trustpilot = (window as TrustpilotWindow).Trustpilot
        if (!collector || typeof trustpilot?.loadFromElement !== "function") {
            setStatus("error")
            return
        }

        try {
            trustpilot.loadFromElement(collector, true)
            setStatus("ready")
        } catch {
            setStatus("error")
        }
    }

    return (
        <div className="mt-6">
            <p id="trustpilot-consent-details" className="max-w-3xl text-sm leading-7 text-[var(--text-secondary)]">
                The optional review collector connects to Trustpilot only when you choose to load it.
                Trustpilot may receive your IP address and browser details and use cookies.
                You can use the review links above without loading the collector here.{" "}
                <a href={TRUSTPILOT.privacyUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-4">
                    Trustpilot privacy policy
                </a>
            </p>

            {status === "idle" ? (
                <button
                    type="button"
                    onClick={() => setStatus("loading")}
                    aria-describedby="trustpilot-consent-details"
                    className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] px-5 py-3 text-sm font-bold text-[var(--text-primary)] hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                    Load Trustpilot review collector
                </button>
            ) : (
                <>
                    {/* onReady runs after the first load and on later SPA mounts;
                        Next deduplicates the bootstrap script across navigation. */}
                    <Script
                        id="carmazium-trustpilot-bootstrap"
                        src={TRUSTPILOT.bootstrapUrl}
                        strategy="afterInteractive"
                        onReady={initialiseCollector}
                        onError={() => setStatus("error")}
                    />
                    <div className="mt-4 rounded-xl bg-white p-4">
                        <div
                            ref={collectorRef}
                            className="trustpilot-widget"
                            data-locale={TRUSTPILOT.locale}
                            data-template-id={TRUSTPILOT.reviewCollectorTemplateId}
                            data-businessunit-id={TRUSTPILOT.businessUnitId}
                            data-style-height="52px"
                            data-style-width="100%"
                            data-theme="light"
                        >
                            <a href={TRUSTPILOT.profileUrl} target="_blank" rel="noopener noreferrer">Trustpilot</a>
                        </div>
                    </div>
                </>
            )}

            {status === "loading" && (
                <p role="status" className="mt-3 text-sm text-[var(--text-muted)]">Loading Trustpilot. You can also use the review links above.</p>
            )}
            {status === "error" && (
                <p role="status" className="mt-3 text-sm text-[var(--text-secondary)]">
                    The collector could not load. You can still read or write a review using the Trustpilot links above.
                </p>
            )}
        </div>
    )
}
