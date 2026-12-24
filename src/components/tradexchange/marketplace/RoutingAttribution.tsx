import React from 'react'

/** Compact attribution beside the data, without changing third-party source wording. */
export function RoutingAttribution({ routeMiles, attribution }: { routeMiles?: number | null; attribution?: string | null }) {
    const distance = typeof routeMiles === 'number' && Number.isFinite(routeMiles) ? 'Road distance: ' + routeMiles.toFixed(1) + ' miles.' : ''
    if (!distance && !attribution) return null
    return <div className="space-y-1 text-base">
        {distance && <p>{distance}</p>}
        {attribution && <p>{attribution.split(/(Google Maps)/).map((part, index) => part === 'Google Maps'
            ? <span key={index} translate="no" className="notranslate text-[#1F1F1F] dark:text-white" style={{ whiteSpace: 'nowrap', fontFamily: 'Roboto, sans-serif', fontSize: 16, fontStyle: 'normal', fontWeight: 400, letterSpacing: 'normal' }}>{part}</span>
            : part)}</p>}
    </div>
}
