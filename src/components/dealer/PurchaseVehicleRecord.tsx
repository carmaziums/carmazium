"use client"

import * as React from "react"
import Image from "next/image"
import dynamic from "next/dynamic"
import { Box, Camera, ClipboardList, History, ShieldAlert } from "lucide-react"
import { ImageLightbox } from "@/components/features/ImageLightbox"
import { ThreeDErrorBoundary } from "@/components/listing/ThreeDErrorBoundary"
import { presentBuyerDamage } from "@/lib/buyerDamagePresentation"
import { parseVehicleImagePresentation } from "@/lib/vehicleImagePresentation"
import type { PurchaseListingRecord } from "@/lib/dealerPurchaseDetail"

// Same viewer and pins as the public advert; loaded only when opened.
const ThreeDVehicleViewer = dynamic(() => import("@/components/listing/ThreeDVehicleViewer").then(m => m.ThreeDVehicleViewer), { ssr: false })

const yesNo = (v: boolean | null) => v == null ? "Not provided" : v ? "Yes" : "No"
const fmtDateTime = (v: string | null) => v ? new Date(v).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "an unknown time"
const fmtDate = (v: string | null) => v ? new Date(v).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null

function Row({ label, value }: { label: string; value: React.ReactNode }) {
    if (value == null || value === "") return null
    return (
        <div className="flex justify-between gap-4 border-b border-[var(--border-default)] py-2 text-sm last:border-0">
            <span className="text-[var(--text-muted)]">{label}</span>
            <span className="text-right font-semibold text-[var(--text-primary)] break-words">{value}</span>
        </div>
    )
}

/**
 * The advert a dealer bought against: every photo (full screen, zoomable via
 * the lightbox), the seller's description, specification, history, seller
 * declarations and declared damage. Used during physical inspection.
 * Listing evidence only: seller contact details are never shown here.
 */
export function PurchaseVehicleRecord({ record, title, purchasedAt = null }: { record: PurchaseListingRecord; title: string; purchasedAt?: string | null }) {
    const photos = React.useMemo(
        () => (Array.isArray(record.images) ? record.images : []).filter((raw): raw is string => typeof raw === 'string' && Boolean(raw))
            .map(raw => ({ raw, src: parseVehicleImagePresentation(raw).src })),
        [record.images])
    // The purchase record owns its damage and model identity. A later live
    // listing report must never repair or replace this saved evidence.
    const damagePresentation = React.useMemo(() => presentBuyerDamage({ source: 'purchase', snapshot: record }), [record])
    const damageRecords = damagePresentation.records
    const damagePhotos = damagePresentation.photoUrls
    const damagePins = damagePresentation.pins
    const [lightbox, setLightbox] = React.useState<{ record: PurchaseListingRecord; images: string[]; index: number } | null>(null)
    const [show3d, setShow3d] = React.useState(false)
    // Owner policy: gallery photos are not kept forever (only damage evidence
    // is), so a photo may disappear once the seller's listing or account goes.
    const [missing, setMissing] = React.useState<Set<number>>(() => new Set())
    const [selectedDamageId, setSelectedDamageId] = React.useState<string | null>(null)
    React.useEffect(() => {
        setLightbox(null)
        setShow3d(false)
        setSelectedDamageId(null)
        setMissing(new Set())
    }, [record])
    const d = record.sellerDeclarations
    const features = Array.isArray(record.features) ? (record.features as unknown[]).filter(f => typeof f === "string") as string[] : []

    return (
        <section id="original-listing" className="dealer-glass-card p-5 md:p-7 space-y-5">
            <div>
                <h2 className="flex items-center gap-2 text-lg font-black"><ClipboardList size={20} className="text-primary" /> Listing record</h2>
                {/* Honest provenance: the purchase-time snapshot, or the current
                    advert for purchases made before snapshots existed. */}
                <p className={`mt-2 flex items-start gap-2 rounded-xl border p-3 text-xs leading-relaxed text-[var(--text-secondary)] ${record.source === "PURCHASE_SNAPSHOT" ? "border-emerald-500/30 bg-emerald-500/10" : "border-amber-500/30 bg-amber-500/10"}`}>
                    <History size={15} className={`mt-0.5 shrink-0 ${record.source === "PURCHASE_SNAPSHOT" ? "text-emerald-500" : "text-amber-500"}`} />
                    {record.source === "PURCHASE_SNAPSHOT"
                        ? <>{record.capturedAfterSale
                            ? `Saved ${fmtDateTime(record.capturedAt ?? null)}, after the sale was recorded on ${fmtDateTime(purchasedAt)}. The seller could have changed the advert in between.`
                            : `Saved when you bought this vehicle${record.capturedAt ? `, ${fmtDate(record.capturedAt)}` : ""}.`} Later changes by the seller don&apos;t affect it.{record.removedFromSaleAt ? ` The live advert was removed ${fmtDate(record.removedFromSaleAt)}.` : ""}</>
                        : <>Current listing{record.lastUpdatedAt ? `, last updated ${fmtDate(record.lastUpdatedAt)}` : ""}. The seller may have changed it since you bought the vehicle.{record.removedFromSaleAt ? ` Removed from sale ${fmtDate(record.removedFromSaleAt)}.` : ""}</>}
                </p>
            </div>

            {photos.length > 0 ? (
                <div>
                    <p className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]"><Camera size={14} /> {photos.length} photos</p>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {photos.map((p, i) => (
                            <button key={`${p.raw}-${i}`} type="button" onClick={() => setLightbox({ record, images: photos.map(x => x.src), index: i })}
                                className="relative aspect-[4/3] overflow-hidden rounded-lg border border-[var(--border-default)]"
                                aria-label={`Open photo ${i + 1} of ${photos.length}`}>
                                {missing.has(i) ? (
                                    <span className="absolute inset-0 flex items-center justify-center bg-[var(--bg-input)] p-1 text-center text-[10px] text-[var(--text-muted)]">Photo no longer available</span>
                                ) : (
                                    <Image src={p.src} alt="" fill sizes="(max-width: 640px) 33vw, 160px" className="object-cover" loading="lazy"
                                        onError={() => setMissing(prev => new Set(prev).add(i))} />
                                )}
                            </button>
                        ))}
                    </div>
                </div>
            ) : <p className="text-sm text-[var(--text-muted)]">No photos are stored for this listing.</p>}
            {photos.length > 0 && (
                <p className="-mt-3 text-xs text-[var(--text-muted)]">
                    Gallery photos stay available while the listing is active. Declared-damage details and photos are kept as your purchase record.
                </p>
            )}

            {record.description && (
                <div>
                    <h3 className="mb-1 text-sm font-black">Seller&apos;s description</h3>
                    <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--text-secondary)]">{record.description}</p>
                </div>
            )}

            <div>
                <h3 className="mb-1 text-sm font-black">Specification and history</h3>
                <Row label="Variant" value={record.variant} />
                <Row label="First registered" value={record.firstRegistered} />
                <Row label="Fuel" value={record.fuelType} />
                <Row label="Transmission" value={record.transmission} />
                <Row label="Body" value={record.bodyType} />
                <Row label="Drive" value={record.driveType} />
                <Row label="Engine" value={record.engineSize ? `${record.engineSize} cc` : null} />
                <Row label="Power" value={record.bhp ? `${record.bhp} bhp` : null} />
                <Row label="Colour" value={record.color} />
                <Row label="Doors / seats" value={record.doors || record.seats ? `${record.doors ?? "–"} / ${record.seats ?? "–"}` : null} />
                <Row label="VIN" value={record.vin} />
                <Row label="Previous owners" value={record.owners} />
                <Row label="Keys" value={record.numberOfKeys} />
                <Row label="Service history" value={record.serviceHistory} />
                <Row label="MOT" value={[record.motStatus, record.motExpiryDate ? `expires ${fmtDate(record.motExpiryDate)}` : null].filter(Boolean).join(", ")} />
                <Row label={record.damageSchemaVersion === 2 ? 'Reported damage grade' : 'Seller-reported exterior grade'} value={damagePresentation.canGrade && damagePresentation.grade !== null ? `Grade ${damagePresentation.grade}` : null} />
                <Row label="Insurance write-off" value={record.writeOffCategory && record.writeOffCategory !== "NONE" ? record.writeOffCategory : null} />
                {features.length > 0 && <Row label="Features" value={features.join(", ")} />}
            </div>

            <div>
                <h3 className="mb-1 flex items-center gap-2 text-sm font-black"><ShieldAlert size={16} className="text-primary" /> Seller declarations</h3>
                <Row label="Known mechanical issues" value={d.mechanicalIssues || "None declared"} />
                <Row label="Known electrical issues" value={d.electricalIssues || "None declared"} />
                <Row label="Outstanding finance" value={yesNo(d.hasOutstandingFinance)} />
                <Row label="Stolen and recovered" value={yesNo(d.stolenRecovered)} />
                <Row label="Seller is registered keeper" value={yesNo(d.isLegalRegisteredKeeper)} />
            </div>

            <div>
                <h3 className="mb-2 text-sm font-black">Declared damage{damagePresentation.availability === 'ready' ? ` (${damageRecords.length})` : ''}</h3>
                {record.damageSchemaVersion === 2 && damagePresentation.canGrade && damagePresentation.grade !== null && <p className="mb-3 text-sm text-[var(--text-muted)]">This grade reflects the count of seller-reported damage entries. It is not an independent inspection.</p>}
                {damagePresentation.reason && <p role="status" className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-[var(--text-secondary)]">{damagePresentation.reason}</p>}
                {damagePresentation.canRenderModel && damagePins.length > 0 && (
                    <div className="mb-3">
                        <button type="button" onClick={() => setShow3d(v => !v)} aria-expanded={show3d}
                            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[var(--border-default)] px-4 text-sm font-semibold hover:border-primary/50">
                            <Box size={16} /> {show3d ? "Hide 3D damage markers" : `Show ${damagePins.length} damage marker${damagePins.length === 1 ? "" : "s"} in 3D`}
                        </button>
                        {show3d && (
                            <div className="mt-3">
                                <ThreeDErrorBoundary key={`${damagePresentation.viewerProvenance.damageSchemaVersion}:${damagePresentation.viewerProvenance.damageModelId}`} fallback={
                                    <p className="rounded-xl border border-[var(--border-default)] p-4 text-sm text-[var(--text-muted)]">
                                        3D preview isn&apos;t available on this device. The damage is listed below.
                                    </p>
                                }>
                                    <ThreeDVehicleViewer
                                        bodyType={record.bodyType ?? undefined}
                                        damageSchemaVersion={damagePresentation.viewerProvenance.damageSchemaVersion}
                                        damageModelId={damagePresentation.viewerProvenance.damageModelId}
                                        markedZones={damageRecords.flatMap(r => r.rawPart ? [r.rawPart] : [])}
                                        selectedZone={selectedDamageId ? damageRecords.find(r => r.id === selectedDamageId)?.rawPart ?? null : null}
                                        onZoneClick={part => {
                                            const match = damageRecords.find(r => r.rawPart === part)
                                            setSelectedDamageId(prev => prev === match?.id ? null : match?.id ?? null)
                                        }}
                                        damagePins={damagePins}
                                        selectedDamageId={selectedDamageId}
                                        onDamagePinPress={id => setSelectedDamageId(prev => prev === id ? null : id)}
                                    />
                                </ThreeDErrorBoundary>
                            </div>
                        )}
                    </div>
                )}
                {damagePresentation.canSayNoDamage && <p className="text-sm text-[var(--text-muted)]">No damage was declared on the listing.</p>}
                {damageRecords.length > 0 && (
                    <ul className="space-y-2">
                        {damageRecords.map(item => (
                            <li key={item.key} className={`flex items-center gap-3 rounded-xl border p-2 ${item.id && selectedDamageId === item.id ? "border-primary" : "border-[var(--border-default)]"}`}>
                                {item.imageUrl ? (
                                    <button type="button" onClick={() => setLightbox({ record, images: damagePhotos, index: damagePhotos.indexOf(item.imageUrl!) })}
                                        className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg" aria-label={`Open damage photo: ${item.part}`}>
                                        <Image src={item.imageUrl} alt="" fill sizes="80px" className="object-cover" />
                                    </button>
                                ) : <span className="h-14 w-20 shrink-0 rounded-lg bg-[var(--bg-input)]" aria-hidden />}
                                <span className="text-sm"><span className="font-bold">{damagePins.find(p => p.id === item.id) ? `${damagePins.find(p => p.id === item.id)!.number}. ` : ""}{item.part}</span><br /><span className="text-[var(--text-muted)]">{item.type}{item.size ? ` · ${item.size}` : ''}</span>{item.description && item.description !== item.type && <span className="mt-1 block whitespace-pre-wrap text-[var(--text-secondary)]">{item.description}</span>}{item.issue && <span className="mt-1 block text-xs text-amber-500">{item.issue}</span>}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            {lightbox && lightbox.record === record && <ImageLightbox images={lightbox.images} alt={title} startIndex={Math.max(0, lightbox.index)} open onClose={() => setLightbox(null)} />}
        </section>
    )
}
