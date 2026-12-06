"use client"
import { requestSearchLocation } from '@/lib/retailLocation'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useLocation } from '@/context/LocationContext'
import { discoveryRegions, discoveryRadii, type DiscoveryFilters } from '@/lib/tradeMarketplace'

const field = 'mt-1 min-h-12 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-[var(--text-primary)]'
export function ProviderLocationFilters({ value, onChange }: { value: DiscoveryFilters; onChange: (value: DiscoveryFilters) => void }) {
    const { location } = useLocation()
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const generation = useRef(0), latest = useRef(value)
    latest.current = value
    useEffect(() => () => { generation.current++ }, [])
    function change(next: DiscoveryFilters) { generation.current++; setBusy(false); setError(''); onChange(next) }
    function locate() {
        const ticket = ++generation.current
        setError(''); setBusy(true)
        // Clear the previous centre before requesting permission; a denial cannot reuse it.
        onChange({ ...value, nearPostcode: '', latitude: '', longitude: '' })
        if (!navigator.geolocation) { setBusy(false); setError('Location is unavailable. Enter a postcode instead.'); return }
        void requestSearchLocation().then(({ coords }) => {
            if (ticket !== generation.current) return
            setBusy(false)
            onChange({ ...latest.current, nearPostcode: '', latitude: coords.latitude.toFixed(4), longitude: coords.longitude.toFixed(4) })
        }, () => { if (ticket === generation.current) { setBusy(false); setError('Location permission was denied or timed out. Enter a postcode instead.') } })
    }
    return <fieldset className="space-y-4 text-[var(--text-primary)]"><legend className="font-bold">Provider location</legend>
        <label className="block text-sm font-semibold">Search near postcode<input className={field} maxLength={12} autoComplete="postal-code" value={value.nearPostcode || ''} onChange={e => change({ ...value, nearPostcode: e.target.value, latitude: '', longitude: '' })} /></label>
        <Button type="button" variant="outline" className="min-h-12 w-full" disabled={busy} onClick={locate}>{busy ? 'Finding your location…' : 'Use current location'}</Button>
        {(location.postcode || location.lat !== null && location.lng !== null) && <Button type="button" variant="outline" className="min-h-12 w-full" onClick={() => change({ ...value, nearPostcode: location.postcode || '', latitude: location.postcode ? '' : location.lat?.toFixed(4) ?? '', longitude: location.postcode ? '' : location.lng?.toFixed(4) ?? '' })}>Use saved retail location</Button>}
        {value.latitude && value.longitude && <p role="status">Location selected. Choose a radius or nearest first, then apply filters. Entering a postcode replaces this location.</p>}
        {error && <p role="alert">{error}</p>}
        <label className="block text-sm font-semibold">Provider radius<select className={field} value={value.radiusMiles || 'unlimited'} onChange={e => change({ ...value, radiusMiles: e.target.value })}>{discoveryRadii.map(r => <option key={r} value={r}>{r === 'unlimited' ? 'Any distance' : r + ' miles'}</option>)}</select></label>
        <label className="block text-sm font-semibold">Provider region<select className={field} value={value.region || ''} onChange={e => change({ ...value, region: e.target.value })}><option value="">Any region</option>{discoveryRegions.map(r => <option key={r}>{r}</option>)}</select></label>
        <label className="block text-sm font-semibold">County or council area<input className={field} maxLength={120} placeholder="For example, Birmingham" value={value.county || ''} onChange={e => change({ ...value, county: e.target.value })} /></label>
        <label className="block text-sm font-semibold">Provider order<select className={field} value={value.sort || 'name'} onChange={e => change({ ...value, sort: e.target.value })}><option value="name">Business name A–Z</option><option value="nearest">Nearest first</option></select></label>
        <p className="text-sm">Radius uses straight-line distance from the business postcode centre, not road mileage. Region and county/council area match the provider's base. Enter the full area name. England, Scotland and Wales only. Service coverage is checked separately.</p>
    </fieldset>
}
