"use client"

import * as React from "react"
import Image from "next/image"

type Position = { scale: number; x: number; y: number }
const initial: Position = { scale: 1, x: 0, y: 0 }
const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value))

/** The viewport stays fixed while the photo pans, keeping touch coordinates stable. */
export function ZoomableListingPhoto({ src, alt, priority, onSwipe }: {
    src: string; alt: string; priority?: boolean; onSwipe: (delta: number) => void
}) {
    const viewport = React.useRef<HTMLDivElement>(null)
    const pointers = React.useRef(new Map<number, { x: number; y: number }>())
    const gesture = React.useRef<{ start: Position; x: number; y: number; distance: number; multi: boolean } | null>(null)
    const current = React.useRef<Position>(initial)
    const [position, setPosition] = React.useState(initial)
    const update = (next: Position) => {
        const el = viewport.current
        const scale = Math.max(1, Math.min(4, next.scale))
        const value = { scale, x: scale === 1 ? 0 : clamp(next.x, (el?.clientWidth ?? 0) * (scale - 1) / 2), y: scale === 1 ? 0 : clamp(next.y, (el?.clientHeight ?? 0) * (scale - 1) / 2) }
        current.current = value
        setPosition(value)
    }
    const zoom = (requested: number, clientX?: number, clientY?: number) => {
        const rect = viewport.current?.getBoundingClientRect()
        if (!rect) return
        const old = current.current, scale = Math.max(1, Math.min(4, requested))
        const x = (clientX ?? rect.left + rect.width / 2) - rect.left - rect.width / 2
        const y = (clientY ?? rect.top + rect.height / 2) - rect.top - rect.height / 2
        update({ scale, x: x - (x - old.x) * scale / old.scale, y: y - (y - old.y) * scale / old.scale })
    }
    React.useEffect(() => {
        const el = viewport.current
        if (!el) return
        const wheel = (event: WheelEvent) => {
            event.preventDefault()
            zoom(current.current.scale * Math.exp(-event.deltaY * 0.002), event.clientX, event.clientY)
        }
        const resize = new ResizeObserver(() => update(initial))
        resize.observe(el)
        el.addEventListener('wheel', wheel, { passive: false })
        return () => { resize.disconnect(); el.removeEventListener('wheel', wheel) }
        // Zoom reads live geometry and refs; no listener recreation during a gesture.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    const begin = () => {
        const values = [...pointers.current.values()]
        if (!values.length) { gesture.current = null; return }
        const a = values[0], b = values[1]
        gesture.current = { start: { ...current.current }, x: b ? (a.x + b.x) / 2 : a.x, y: b ? (a.y + b.y) / 2 : a.y,
            distance: b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : 0, multi: !!b || !!gesture.current?.multi }
    }
    return <div ref={viewport} className="absolute inset-0 overflow-hidden" style={{ touchAction: 'none', userSelect: 'none', cursor: position.scale > 1 ? 'grab' : 'zoom-in' }}
        onDoubleClick={e => { e.stopPropagation(); zoom(current.current.scale > 1 ? 1 : 2, e.clientX, e.clientY) }}
        onPointerDown={e => {
            if (e.pointerType === 'mouse' && e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); begin()
        }}
        onPointerMove={e => {
            if (!pointers.current.has(e.pointerId) || !gesture.current) return
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
            const [a, b] = [...pointers.current.values()], g = gesture.current
            if (b) {
                const rect = e.currentTarget.getBoundingClientRect()
                const scale = Math.max(1, Math.min(4, g.start.scale * Math.hypot(a.x - b.x, a.y - b.y) / g.distance))
                const x = (a.x + b.x) / 2 - rect.left - rect.width / 2, y = (a.y + b.y) / 2 - rect.top - rect.height / 2
                update({ scale, x: x - (g.x - rect.left - rect.width / 2 - g.start.x) * scale / g.start.scale, y: y - (g.y - rect.top - rect.height / 2 - g.start.y) * scale / g.start.scale })
            } else if (g.start.scale > 1) update({ scale: g.start.scale, x: g.start.x + a.x - g.x, y: g.start.y + a.y - g.y })
        }}
        onPointerUp={e => {
            const g = gesture.current
            if (g && !g.multi && g.start.scale === 1 && Math.abs(e.clientX - g.x) > 55 && Math.abs(e.clientX - g.x) > Math.abs(e.clientY - g.y) * 1.4) onSwipe(e.clientX < g.x ? 1 : -1)
            pointers.current.delete(e.pointerId); begin()
        }}
        onPointerCancel={e => { pointers.current.delete(e.pointerId); begin() }}
    >
        <div className="absolute inset-0 pointer-events-none" style={{ transform: `translate(${position.x}px, ${position.y}px) scale(${position.scale})` }}>
            <Image src={src} alt={alt} unoptimized fill sizes="100vw" className="object-contain" priority={priority} draggable={false} />
        </div>
        <div className="absolute bottom-6 md:bottom-28 left-1/2 -translate-x-1/2 flex rounded-full bg-black/75 text-white z-10"
            onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
            <button type="button" aria-label="Zoom out" disabled={position.scale <= 1} className="min-w-12 h-12 px-3 disabled:opacity-40" onClick={() => zoom(current.current.scale - 0.5)}>−</button>
            <button type="button" aria-label="Reset photo zoom" className="min-w-16 h-12 px-3" onClick={() => zoom(1)}>{Math.round(position.scale * 100)}%</button>
            <button type="button" aria-label="Zoom in" disabled={position.scale >= 4} className="min-w-12 h-12 px-3 disabled:opacity-40" onClick={() => zoom(current.current.scale + 0.5)}>+</button>
        </div>
    </div>
}
