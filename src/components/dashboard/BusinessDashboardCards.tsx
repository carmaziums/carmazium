"use client"
import { DealerAttentionPanel } from '@/components/dealer/DealerAttentionPanel'
import { useEffect, useRef } from 'react'
import Link from 'next/link'
import styles from './BusinessDashboardCards.module.css'
import { Car, Gavel, Briefcase, CalendarDays, MessageSquare, Wallet, Users, BarChart3, ShoppingBag, ShieldCheck, Settings, LayoutGrid, Plus, ArrowUp, ArrowDown } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { DashboardMetricCard, businessCardThemes } from './DashboardMetricCard'
import { useBusinessDashboard } from '@/lib/useBusinessDashboard'
import { dashboardThemes, dashboardSizes, defaultPreferences, moveDashboardItem, orderDashboardItems, parseDashboardPreferences } from '@/lib/dashboardPreferences'

const icons: Record<string, typeof Car> = {'car-outline':Car,'hammer-outline':Gavel,'briefcase-outline':Briefcase,'calendar-outline':CalendarDays,'chatbubble-outline':MessageSquare,'wallet-outline':Wallet,'people-outline':Users,'bar-chart-outline':BarChart3,'bag-outline':ShoppingBag,'shield-checkmark-outline':ShieldCheck,'settings-outline':Settings}
export const metricLabels:Record<string,string> = {activeListings:'Active vehicles',allListings:'All vehicle listings',activeAuctions:'Active vehicle auctions',approvedServices:'Approved capabilities',activeJobs:'Work in progress',completedJobs:'Completed work',releasedTransfers:'Released transfers',awaitingRelease:'Awaiting release',open:'Shortcut only'}
const field = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-700'

export function BusinessDashboardCards({userId, includeDealerAttention = false}:{userId:string; includeDealerAttention?:boolean}) {
 const d = useBusinessDashboard()
 const customise = useRef<HTMLButtonElement>(null), saveButton = useRef<HTMLButtonElement>(null), wasEditing = useRef(false)
 useEffect(() => {
  if (d.editing && !wasEditing.current) saveButton.current?.focus()
  if (!d.editing && wasEditing.current) customise.current?.focus()
  wasEditing.current = d.editing
 }, [d.editing])
 useEffect(() => { const refresh = () => { void d.load() }; window.addEventListener('focus',refresh); return () => window.removeEventListener('focus',refresh) }, [d.load])
 useEffect(() => {
  if (!d.editing) return
  const warn = (e:BeforeUnloadEvent) => { e.preventDefault(); e.returnValue='' }
  const navigate = (e:MouseEvent) => {
   const link = (e.target as Element)?.closest?.('a[href]') as HTMLAnchorElement | null
   if (!link || link.target === '_blank' || e.ctrlKey || e.metaKey) return
   if (d.busy || !window.confirm('Discard unsaved dashboard changes and open this section?')) { e.preventDefault(); e.stopPropagation() }
   else d.cancel()
  }
  window.addEventListener('beforeunload',warn); document.addEventListener('click',navigate,true)
  return () => { window.removeEventListener('beforeunload',warn); document.removeEventListener('click',navigate,true) }
 }, [d.editing,d.busy,d.cancel])
 const prefs = d.editing ? d.draft : d.data?.preferences ?? defaultPreferences()
 const ordered = orderDashboardItems(d.data?.cards ?? [],prefs)
 const added = ordered.filter(c => !prefs.removed?.includes(c.id))
 const visible = added.filter(c => d.editing || !prefs.hidden.includes(c.id))
 const finish = () => {d.cancel(); customise.current?.focus()}
 return <section aria-label="Your business dashboard" data-business-dashboard className="space-y-4 scroll-mt-24">
  <div className="flex flex-wrap items-center justify-between gap-4"><div><p className="text-sm font-semibold text-primary">{d.data?.businessName || 'Your business'}</p><h2 className="text-xl sm:text-2xl font-black">Your business at a glance</h2></div><div className="flex flex-wrap gap-2"><Button variant="outline" disabled={d.busy || d.editing} onClick={() => void d.load()}>Refresh</Button><button ref={customise} type="button" className="min-h-11 rounded-xl bg-primary px-5 py-2 font-bold text-white disabled:opacity-50" disabled={!d.data || d.busy || d.editing} onClick={d.begin}>Customise dashboard</button><span data-dashboard-assistant-slot className="inline-flex" /></div></div>
  {d.error && <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-rose-950"><p>{d.error}</p>{d.editing && <p className="mt-2 text-sm">Your changes are still here. If another device saved a layout, cancel and refresh before trying again.</p>}</div>}
  {d.notice && <p role="status" className="text-sm">{d.notice}</p>}
  {d.busy && <p role="status">{d.editing ? 'Saving your dashboard…' : 'Refreshing your dashboard…'}</p>}
  {includeDealerAttention && <DealerAttentionPanel businessAlerts={d.data?.alerts} businessLoading={!d.data && !d.error} businessError={!!d.error} retryBusiness={() => void d.load()} />}
  {!includeDealerAttention && !!d.data?.alerts.length && <aside aria-label="Important business alerts" className="space-y-1 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-slate-900"><h3 className="font-bold">Needs your attention</h3><p className="sr-only">These important checks always stay visible.</p>{d.data.alerts.map(a => <Link key={a.id} href={a.href} className="block min-h-11 rounded-lg p-2 font-semibold underline decoration-amber-500 underline-offset-4 focus-visible:outline-2">{a.label}</Link>)}</aside>}
  {d.editing && <div className="space-y-4 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4" aria-label="Dashboard editor"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold text-lg">Make it yours</h3><p className="text-sm">Preview your changes below. Save to use this layout on your other devices.</p></div><div className="flex flex-wrap gap-2"><Button ref={saveButton} disabled={d.busy} onClick={() => void d.save().then(() => customise.current?.focus())}>Save layout</Button><Button disabled={d.busy} variant="outline" onClick={finish}>Cancel</Button><Button disabled={d.busy} variant="ghost" onClick={() => d.setDraft(defaultPreferences())}>Reset to default</Button></div></div>
   {d.data?.revision === 0 && <Button variant="outline" disabled={d.busy} onClick={() => { const old = parseDashboardPreferences(localStorage.getItem(`carmazium:dashboard:v1:${userId}:dealer`));const allowed = new Set(ordered.map(c => c.id)); d.setDraft({...old,order:old.order.filter(id=>allowed.has(id)),hidden:old.hidden.filter(id=>allowed.has(id))}) }}>Import this browser’s previous layout</Button>}
   <p className="text-sm">Use Earlier and Later to rearrange cards with a keyboard or touch. Hide keeps a card in your layout; remove moves it into the card library.</p>
  </div>}
  {!visible.length && d.data && <div className="rounded-2xl border border-dashed p-8 text-center"><LayoutGrid className="mx-auto mb-3" aria-hidden="true"/><p>No cards are showing. Customise your dashboard to add or show cards.</p></div>}
  <div className={styles.container}><div className={`${styles.grid} ${d.editing ? styles.editing : ''}`}>{visible.map((card,index) => {
    const appearance = prefs.appearance?.[card.id] ?? {}, theme = appearance.theme || card.theme, size = appearance.size || 'compact'
    const hidden = prefs.hidden.includes(card.id)
    const change = (key:string,value:string) => d.setDraft({...prefs,appearance:{...prefs.appearance,[card.id]:{...appearance,[key]:value}}})
    const metricChanged = appearance.metric !== d.data?.preferences.appearance?.[card.id]?.metric
    return <article key={card.id} data-card-id={card.id} className={`min-w-0 ${size === 'wide' && !d.editing ? styles.wide : ''} ${hidden ? 'opacity-70' : ''}`}>
      <div className={d.editing ? '' : 'h-full'}><DashboardMetricCard href={card.href} label={card.label} value={d.editing && (metricChanged || card.value === undefined) ? 'Preview' : card.value ?? 'Open'} detail={d.editing && metricChanged ? `${metricLabels[appearance.metric || card.metrics[0]]} · loaded after saving` : card.detail} icon={icons[card.icon] || LayoutGrid} compact={size === 'compact'} compactDetail={(appearance.metric || card.metrics[0]) === 'releasedTransfers' ? 'Released · not bank payouts' : (appearance.metric || card.metrics[0]) === 'awaitingRelease' ? 'Pending release' : undefined} {...(businessCardThemes[theme] || businessCardThemes.ocean)} /></div>
      {d.editing && <fieldset disabled={d.busy} aria-label={`${card.label} settings`} className="mt-2 space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 disabled:opacity-60">
       <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => d.setDraft({...prefs,hidden:hidden ? prefs.hidden.filter(id=>id!==card.id) : [...prefs.hidden,card.id]})}>{hidden ? 'Show card' : 'Hide card'}</Button><Button variant="ghost" onClick={() => d.setDraft({...prefs,removed:[...(prefs.removed||[]),card.id]})}>Remove card</Button></div>
       <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><label className="text-sm font-semibold">Colour<select className={field} value={theme} onChange={e=>change('theme',e.target.value)}>{dashboardThemes.map(t=><option key={t} value={t}>{t[0].toUpperCase()+t.slice(1)}</option>)}</select></label><label className="text-sm font-semibold">Size<select className={field} value={size} onChange={e=>change('size',e.target.value)}>{dashboardSizes.map(t=><option key={t} value={t}>{t[0].toUpperCase()+t.slice(1)}</option>)}</select></label></div>
       <label className="block text-sm font-semibold">Show on card<select className={field} value={appearance.metric || card.metrics[0]} onChange={e=>change('metric',e.target.value)}>{card.metrics.map(m=><option key={m} value={m}>{metricLabels[m] || m}</option>)}</select></label>
       <div className="flex flex-wrap gap-2">{([-1,1] as const).map(direction=><Button key={direction} variant="outline" aria-label={`Move ${card.label} ${direction<0?'earlier':'later'}`} disabled={direction<0 ? index===0 : index===visible.length-1} onClick={e=>{const control=e.currentTarget;d.setDraft(moveDashboardItem(prefs,visible.map(c=>c.id),card.id,direction));requestAnimationFrame(()=>{if(!control.disabled)control.focus();else control.parentElement?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()})}}>{direction<0 ? <ArrowUp size={16} aria-hidden="true"/> : <ArrowDown size={16} aria-hidden="true"/>}{direction<0?'Earlier':'Later'}</Button>)}</div>
      </fieldset>}
    </article>
  })}</div></div>
  {d.editing && <section aria-label="Card library" className="space-y-3 rounded-2xl border border-dashed p-5"><h3 className="text-lg font-bold">Add cards</h3><p className="text-sm">Available cards follow your business capabilities and permissions.</p><div className="flex flex-wrap gap-2">{ordered.filter(c=>prefs.removed?.includes(c.id)).map(card=><Button key={card.id} variant="outline" disabled={d.busy} onClick={()=>d.setDraft({...prefs,removed:prefs.removed?.filter(id=>id!==card.id),hidden:prefs.hidden.filter(id=>id!==card.id)})}><Plus size={16}/>{card.label}</Button>)}</div>{!prefs.removed?.some(id=>ordered.some(c=>c.id===id)) && <p className="text-sm">All available cards are in your layout.</p>}</section>}
 </section>
}
