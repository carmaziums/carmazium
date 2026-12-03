import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import type { ReactNode, ComponentType } from 'react'

// The same visual shell used by the existing administration and business cards.
export function DashboardMetricCard({href,label,value,detail,icon:Icon,cardClass,glowClass,iconClass,compact=false,compactDetail,ariaLabel}: {
  href:string; label:string; value:ReactNode; detail?:string; icon:ComponentType<{size?:number;className?:string}>; cardClass:string; glowClass:string; iconClass:string; compact?:boolean; compactDetail?:string; ariaLabel?:string
}) {
  return <Link href={href} aria-label={ariaLabel || `Open ${label}${compact && detail ? `: ${detail}` : ''}`} className={`group relative block h-full min-w-0 overflow-hidden ${compact ? 'rounded-2xl' : 'rounded-[22px]'} border bg-gradient-to-br ${cardClass} bg-[var(--bg-card)] ${compact ? 'p-3' : 'p-4 sm:p-5'} ${compact ? 'shadow-[0_4px_12px_rgba(15,23,42,0.06)]' : 'shadow-[0_14px_32px_rgba(15,23,42,0.08)]'} motion-safe:hover:-translate-y-1 hover:shadow-[0_20px_42px_rgba(15,23,42,0.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-page)] motion-safe:transition-all duration-300`}>
    <div aria-hidden="true" className={`pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full ${glowClass} blur-2xl`} />
    <div className={`relative flex items-start justify-between gap-2 ${compact ? 'mb-1.5' : 'mb-4'}`}><span className={`flex ${compact ? 'h-8 w-8' : 'h-10 w-10'} shrink-0 items-center justify-center rounded-xl border border-white/30 bg-gradient-to-br ${iconClass} text-white`}><Icon size={compact ? 18 : 20} aria-hidden="true" /></span><ChevronRight size={18} aria-hidden="true" /></div>
    <div className="relative"><p className="break-words text-sm font-bold leading-5">{label}</p>{value != null && <p className={`${compact ? 'mt-1 text-xl sm:text-2xl' : 'mt-2 text-2xl'} break-words font-black tracking-tight`}>{value}</p>}{compact && compactDetail && <p className="mt-1 text-xs leading-4">{compactDetail}</p>}{detail && <p className={compact ? 'sr-only' : 'mt-2 text-sm leading-5'}>{detail}</p>}</div>
  </Link>
}

export const businessCardThemes: Record<string, {cardClass:string;glowClass:string;iconClass:string}> = {
 ocean:{cardClass:'from-blue-50 to-sky-100 border-blue-200 text-slate-900',glowClass:'bg-blue-300/40',iconClass:'from-blue-600 to-indigo-700'},
 teal:{cardClass:'from-teal-50 to-cyan-100 border-teal-200 text-slate-900',glowClass:'bg-teal-300/40',iconClass:'from-teal-600 to-cyan-700'},
 emerald:{cardClass:'from-emerald-50 to-green-100 border-emerald-200 text-slate-900',glowClass:'bg-emerald-300/40',iconClass:'from-emerald-600 to-green-700'},
 amber:{cardClass:'from-amber-50 to-orange-100 border-amber-200 text-slate-900',glowClass:'bg-amber-300/40',iconClass:'from-amber-600 to-orange-700'},
 violet:{cardClass:'from-violet-50 to-purple-100 border-violet-200 text-slate-900',glowClass:'bg-violet-300/40',iconClass:'from-violet-600 to-purple-700'},
 rose:{cardClass:'from-rose-50 to-pink-100 border-rose-200 text-slate-900',glowClass:'bg-rose-300/40',iconClass:'from-rose-600 to-pink-700'},
}
