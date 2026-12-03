"use client"

import { BusinessDashboardCards } from './BusinessDashboardCards'
import { DashboardMetricCard, businessCardThemes } from './DashboardMetricCard'
import styles from './BusinessDashboardCards.module.css'
import { useEffect, useRef, useState } from 'react'
import { Car, PlusCircle, Search, Mail, Heart, Receipt, Settings, Users, Gavel, BarChart3, Wallet, Briefcase, ShieldCheck, Tag, LayoutGrid, MessageSquare } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { useDealerAccess } from '@/context/DealerAccessContext'
import type { DealerPermission } from '@/lib/dealerAccess'
import { Button } from '@/components/ui/Button'
import catalog from '@/data/dashboardCards.json'
import { dashboardThemes, dashboardSizes, defaultPreferences, parseDashboardPreferences, orderDashboardItems, moveDashboardItem, type DashboardPreferences, type DashboardTheme, type DashboardSize } from '@/lib/dashboardPreferences'

const sectionThemes: Record<string, DashboardTheme> = { Sell: 'rose', Selling: 'rose', Buy: 'ocean', Buying: 'ocean', Business: 'violet', Services: 'teal', Account: 'amber' }
const icons: Record<string, typeof Car> = { 'car-outline': Car, 'add-circle-outline': PlusCircle, 'search-outline': Search, 'mail-outline': Mail, 'heart-outline': Heart, 'receipt-outline': Receipt, 'bag-outline': Receipt, 'settings-outline': Settings, 'people-outline': Users, gavel: Gavel, 'hammer-outline': Gavel, 'bar-chart-outline': BarChart3, 'wallet-outline': Wallet, 'cash-outline': Wallet, 'briefcase-outline': Briefcase, 'shield-checkmark-outline': ShieldCheck, 'pricetag-outline': Tag, 'grid-outline': LayoutGrid, 'chatbubbles-outline': MessageSquare, 'chatbubble-outline': MessageSquare }
type Card = { id: string; label: string; section: string; icon: string; href: string; requiredPermission?: string }
const field = 'mt-1 min-h-11 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2 text-sm'

export function DashboardCards({ mode }: { mode: 'dealer' | 'personal' | 'business' }) {
  const { user } = useAuth()
  if (mode === 'business' || (mode === 'dealer' && process.env.NEXT_PUBLIC_BUSINESS_DASHBOARD_ENABLED === 'true')) return user ? <BusinessDashboardCards key={user.id} userId={user.id} includeDealerAttention={mode === 'dealer'} /> : null
  return user ? <AccountCards key={user.id + ':' + mode} userId={user.id} mode={mode} /> : null
}

function AccountCards({ userId, mode }: { userId: string; mode: 'dealer' | 'personal' }) {
  const access = useDealerAccess()
  const storageKey = 'carmazium:dashboard:v1:' + userId + ':' + mode
  const [preferences, setPreferences] = useState<DashboardPreferences>(defaultPreferences)
  const [draft, setDraft] = useState<DashboardPreferences>(defaultPreferences)
  const [ready, setReady] = useState(false)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const customise = useRef<HTMLButtonElement>(null), saveButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    try { setPreferences(parseDashboardPreferences(localStorage.getItem(storageKey))) }
    catch { setError('Your saved layout could not be loaded. You can retry by refreshing this page.') }
    setReady(true)
  }, [storageKey])
  useEffect(() => { if (editing) saveButton.current?.focus() }, [editing])
  useEffect(() => {
    if (!editing) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    const navigate = (event: MouseEvent) => {
      const link = (event.target as Element)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!link || link.target === '_blank' || event.ctrlKey || event.metaKey) return
      if (!window.confirm('Discard unsaved dashboard changes and open this section?')) { event.preventDefault(); event.stopPropagation() }
      else setEditing(false)
    }
    window.addEventListener('beforeunload', warn); document.addEventListener('click', navigate, true)
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', navigate, true) }
  }, [editing])
  const finish = () => { setEditing(false); requestAnimationFrame(() => customise.current?.focus()) }
  const save = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft))
      setPreferences(draft); setError(null); finish()
    } catch { setError('Layout has not been saved. Your changes are still here; use Save layout to retry.') }
  }
  const permitted = (catalog[mode] as Card[]).filter(item => mode !== 'dealer' || (
    (item.id !== 'dealer-offers-only' || (!access.loading && !access.hasPermission('VIEW_TRADE')))
    && (!item.requiredPermission || (!access.loading && access.hasPermission(item.requiredPermission as DealerPermission)))
  ))
  const prefs = editing ? draft : preferences
  const ordered = orderDashboardItems(permitted, prefs)
  const shown = ordered.filter(item => !prefs.removed?.includes(item.id) && (editing || !prefs.hidden.includes(item.id)))
  return <section aria-label="Your dashboard tools" data-personal-dashboard={mode === 'personal' || undefined} className="space-y-4 scroll-mt-24">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl sm:text-2xl font-bold">Your dashboard</h2><p className="text-sm text-[var(--text-secondary)]">Buying, selling and services in one place.</p></div>
      <div className="flex flex-wrap gap-2"><Button ref={customise} variant="outline" disabled={!ready || editing} onClick={() => { setDraft(parseDashboardPreferences(JSON.stringify(preferences))); setError(null); setEditing(true) }}>Customise dashboard</Button><span data-dashboard-assistant-slot className="inline-flex" /></div>
    </div>
    {error && <p role="alert" className="rounded-xl border border-amber-400 p-3 text-sm">{error}</p>}
    {mode === 'dealer' && access.error && <div role="alert"><p>Some tools are hidden because permissions could not be loaded.</p><Button variant="outline" onClick={() => void access.refresh()}>Retry permissions</Button></div>}
    {!ready ? <p role="status">Loading dashboard layout…</p> : <>
      {editing && <div aria-label="Dashboard editor" className="space-y-3 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4">
        <h3 className="text-lg font-bold">Make it yours</h3><p className="text-sm">Choose colours and sizes, hide or remove cards, and change their order. Save keeps your layout in this browser. All tools remains available from the menu.</p>
        <div className="flex flex-wrap gap-2"><Button ref={saveButton} onClick={save}>Save layout</Button><Button variant="outline" onClick={() => { setDraft(preferences); setError(null); finish() }}>Cancel</Button><Button variant="ghost" onClick={() => setDraft(defaultPreferences())}>Reset to default</Button></div>
      </div>}
      {!shown.length && <p>No cards are showing. Choose Customise dashboard to add or show them again.</p>}
      <div className={styles.container}><div className={styles.grid + (editing ? ' ' + styles.editing : '')}>{shown.map((item,index) => {
        const Icon = icons[item.icon] || LayoutGrid
        const hidden = prefs.hidden.includes(item.id)
        const appearance = prefs.appearance?.[item.id] || {}
        const theme = appearance.theme || sectionThemes[item.section] || 'ocean', size = appearance.size || 'compact'
        const change = (values: { theme?: DashboardTheme; size?: DashboardSize }) => setDraft(current => ({ ...current, appearance: { ...current.appearance, [item.id]: { ...current.appearance?.[item.id], ...values } } }))
        return <article key={item.id} data-card-id={item.id} className={'min-w-0 ' + (size === 'wide' && !editing ? styles.wide : '') + (hidden ? ' opacity-60' : '')}>
          <div className={editing ? '' : 'h-full'}><DashboardMetricCard href={item.href} ariaLabel={item.label} label={item.label} value={null} detail={item.section} compactDetail={item.section} icon={Icon} compact={size === 'compact'} {...businessCardThemes[theme]} /></div>
          {editing && <fieldset aria-label={item.label + ' settings'} className="mt-2 space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3">
            <div className="flex flex-wrap gap-2"><Button variant="outline" role="switch" aria-label={'Show ' + item.label} aria-checked={!hidden} onClick={() => setDraft(current => ({ ...current, hidden: hidden ? current.hidden.filter(id => id !== item.id) : [...current.hidden,item.id] }))}>{hidden ? 'Show card' : 'Hide card'}</Button><Button variant="ghost" onClick={() => setDraft(current => ({ ...current, removed: [...(current.removed || []),item.id] }))}>Remove card</Button></div>
            <label className="block text-sm font-semibold">Colour<select className={field} value={theme} onChange={e => change({theme:e.target.value as DashboardTheme})}>{dashboardThemes.map(t => <option key={t} value={t}>{t[0].toUpperCase()+t.slice(1)}</option>)}</select></label>
            <label className="block text-sm font-semibold">Size<select className={field} value={size} onChange={e => change({size:e.target.value as DashboardSize})}>{dashboardSizes.map(t => <option key={t} value={t}>{t[0].toUpperCase()+t.slice(1)}</option>)}</select></label>
            <div className="flex flex-wrap gap-2">{([-1,1] as const).map(direction => <Button key={direction} variant="outline" aria-label={'Move '+item.label+(direction === -1 ? ' earlier' : ' later')} disabled={direction === -1 ? index === 0 : index === shown.length-1} onClick={() => setDraft(current => moveDashboardItem(current,shown.map(c=>c.id),item.id,direction))}>{direction === -1 ? 'Earlier' : 'Later'}</Button>)}</div>
          </fieldset>}
        </article>
      })}</div></div>
      {editing && <section aria-label="Card library" className="space-y-3 rounded-2xl border border-dashed border-[var(--border-default)] p-4"><h3 className="font-bold">Add cards</h3><div className="flex flex-wrap gap-2">{ordered.filter(item => prefs.removed?.includes(item.id)).map(item => <Button key={item.id} variant="outline" onClick={() => setDraft(current => ({ ...current, removed: current.removed?.filter(id => id !== item.id), hidden: current.hidden.filter(id => id !== item.id) }))}>{item.label}</Button>)}</div>{!ordered.some(item => prefs.removed?.includes(item.id)) && <p className="text-sm">All available cards are in your layout.</p>}</section>}
    </>}
  </section>
}
